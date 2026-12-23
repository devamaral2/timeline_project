import { CONTENT_RULE, RunFailedError } from "@repo/agents";
import { type AgentRole, type AgentRunUpdateData, FALLBACK_ROLE, parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { type ChoiceCompletion, type Clock, decideRoute, forcedDecision, type RoutingDecision, SensitiveDataError, toRunUpdate } from "@repo/routing";
import { sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { choiceWithRouter } from "../model-choice/router-model";
import { hasEmailCommand, parseFallbackCommand, promptOf } from "./commands";
import type { TurnContext } from "./destination";
import { ensureChatTitle } from "./title/chat-title";

/** Escolhe o nome do destino do turno. Pode gravar `routing.decision` e passos pelo `ctx`. */
export type ResolveDestination = (ctx: TurnContext) => Promise<string> | string;

export interface ResolveDestinationDeps {
  /** O modelo barato na nuvem (`free-model/`): a porta da roteadora. Quem escolheu outro modelo o usa por ela (#481). */
  complete: ChoiceCompletion;
  /** O relogio que mede a latencia da roteadora; padrao `Date.now`. */
  clock?: Clock;
}

/**
 * O modo modelo existe para este turno: ha uma escolha (a da conversa ou o padrao da pessoa) e da para usa-la (modelo no
 * catalogo e chave).
 */
async function modelModeAvailable(ctx: TurnContext): Promise<boolean> {
  if (!ctx.model.choice) return false;
  try {
    await ctx.model.resolve();
    return true;
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    if (error instanceof RunFailedError) return false;
    throw error;
  }
}

/**
 * A roteadora como o worker a chama: com a regra do conteudo de fora no sistema (ADR 0080). `packages/routing` nao importa o
 * pacote de agentes, entao quem a poe e o worker (e a avaliacao de modelo, para medir o que roda em producao).
 */
export const withContentRule =
  (complete: ChoiceCompletion): ChoiceCompletion =>
  (request) =>
    complete({ ...request, system: `${request.system}\n\n${CONTENT_RULE}` });

async function decide(ctx: TurnContext, deps: Required<ResolveDestinationDeps>): Promise<RoutingDecision> {
  if (parseFallbackCommand(ctx.turn.text) !== null || hasEmailCommand(ctx.turn.text)) return forcedDecision("agent");

  await ctx.setPhase("routing");
  let decision: RoutingDecision;
  try {
    const complete = withContentRule(choiceWithRouter(deps.complete, () => ctx.routerCredential()));
    decision = await decideRoute({ message: promptOf(ctx.turn.text) }, { complete, clock: deps.clock, signal: ctx.signal });
  } catch (error) {
    // O rotulo SENSIVEL da roteadora (o sanitizador ja rodou no handler): a execucao falha sem nova tentativa e o destino nao
    // e escolhido. Ela nao diz o tipo do dado.
    if (error instanceof SensitiveDataError) {
      await ctx.setPhase(null);
      throw new RunFailedError(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND), false);
    }
    throw error;
  }
  // A configuracao entrega o turno ao modo modelo; sem modelo que de para usar ela vai ao agente geral, que falha dizendo por que.
  if (decision.destination === "config" && !(await modelModeAvailable(ctx))) {
    return { ...decision, destination: "agent", confidence: 0, source: "fallback", reason: "model_unavailable", role: "researcher", roleSource: "fallback" };
  }
  return decision;
}

const DECISION_LOG_PAGE = 500;

type RecordedDecision = AgentRunUpdateData<"routing.decision">;

/** A `routing.decision` que o turno ja gravou (a primeira): quem a le numa nova tentativa nao chama a roteadora de novo. */
async function recordedDecision(ctx: TurnContext): Promise<RecordedDecision | undefined> {
  for (let afterSeq = 0; ; ) {
    const page = await ctx.store.log.read(ctx.run.id, { afterSeq, limit: DECISION_LOG_PAGE });
    for (const entry of page) {
      if (entry.type !== "routing.decision") continue;
      const parsed = parseAgentRunUpdateData("routing.decision", entry.payload);
      if (parsed?.success && "destination" in parsed.data) return parsed.data as RecordedDecision;
    }
    if (page.length < DECISION_LOG_PAGE) return undefined;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/** O ultimo `computer.state` que o turno gravou: quem volta da fila nao repete o mesmo aviso. */
export async function recordedComputer(ctx: TurnContext): Promise<AgentRunUpdateData<"computer.state"> | undefined> {
  let last: AgentRunUpdateData<"computer.state"> | undefined;
  for (let afterSeq = 0; ; ) {
    const page = await ctx.store.log.read(ctx.run.id, { afterSeq, limit: DECISION_LOG_PAGE });
    for (const entry of page) {
      if (entry.type !== "computer.state") continue;
      const parsed = parseAgentRunUpdateData("computer.state", entry.payload);
      if (parsed?.success) last = parsed.data as AgentRunUpdateData<"computer.state">;
    }
    if (page.length < DECISION_LOG_PAGE) return last;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/**
 * O papel do agente geral que a roteadora gravou neste turno (ADR 0051). Sem decisao no log (o destino foi fixado de fora, nos
 * testes) ou sem papel nela (um log de antes dos papeis), `researcher`: na duvida e ele, que contem o organizador.
 */
export async function recordedRole(ctx: TurnContext): Promise<AgentRole> {
  return (await recordedDecision(ctx))?.role ?? FALLBACK_ROLE;
}

/**
 * O resolvedor de destino do `chat-turn`: a rota `model` do payload vai ao destino `model` (escolha do usuario, sem
 * roteadora); a de passos passa pela roteadora (`decideRoute`), ou pelo prefixo `fallback:` que a pula, e a decisao fica no
 * log como `routing.decision` (`toRunUpdate`). Query, escrita, configuracao e agente geral sao os nomes da decisao. O titulo
 * da conversa (`ensureChatTitle`) e gerado para qualquer destino, so depois que a roteadora aceitou o texto: o que ela recusa
 * por dado sensivel nao vai ao modelo do titulo. Em novas tentativas da mesma execucao, o destino ja gravado em
 * `routing.decision` e reaproveitado sem chamar a roteadora outra vez.
 */
export function createResolveDestination(deps: ResolveDestinationDeps): ResolveDestination {
  const resolved = { complete: deps.complete, clock: deps.clock ?? Date.now };
  async function route(ctx: TurnContext): Promise<string> {
    if (ctx.turn.route === "model") return "model";
    const existing = (await recordedDecision(ctx))?.destination;
    if (existing) return existing;
    const decision = await decide(ctx, resolved);
    await ctx.updates.write("routing.decision", toRunUpdate(decision).payload);
    await ctx.setPhase(null);
    return decision.destination;
  }
  return async (ctx) => {
    const destination = await route(ctx);
    await ensureChatTitle(ctx);
    return destination;
  };
}
