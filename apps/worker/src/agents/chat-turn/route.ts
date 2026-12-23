import { RunFailedError } from "@repo/agents";
import { type AgentRole, type AgentRunUpdateData, FALLBACK_ROLE, parseAgentRunUpdateData, type RoutedAgent } from "@repo/contracts/agent-runs";
import {
  type ChoiceCompletion,
  type Clock,
  conversationFallback,
  decideRoute,
  forcedDecision,
  portraitOf,
  type PreviousExchange,
  ROUTER_LABEL_NAMES,
  ROUTER_LABELS,
  type RoutingAgent,
  type RoutingDecision,
  SensitiveDataError,
  toRunUpdate,
} from "@repo/routing";
import { SENSITIVE_DATA_ERROR, sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { choiceWithRouter } from "../model-choice/router-model";
import { cleanForModel } from "../sensitive-data/sensitive-data";
import { hasEmailCommand, parseCompactCommand, parseFallbackCommand, promptOf } from "./commands";
import type { TurnContext } from "./destination";
import { usesGmail } from "./gmail";
import { readRoutingAgents } from "./routing-agents";
import { ensureChatTitle } from "./title/chat-title";

/** O nome de quem responde no agente geral sem agente da pessoa. */
const CONVERSATION_NAME = "Conversa";
/** Quantas execucoes da conversa se olham para achar o pedido anterior (os `/compact` no meio nao contam). */
const PREVIOUS_LOOKBACK = 10;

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

/** O rotulo do destino do app que atendeu o turno (consulta, registro ou config); no agente geral, a Conversa. */
function destinationResponder(destination: RecordedDecision["destination"] | undefined): string {
  const label = ROUTER_LABEL_NAMES.find((name) => {
    const to = ROUTER_LABELS[name];
    return "destination" in to && to.destination !== "agent" && to.destination === destination;
  });
  return label ?? CONVERSATION_NAME;
}

/**
 * O pedido anterior da conversa e o nome de quem o respondeu, para "continua" ficar com o mesmo agente. O recusado por
 * dado sensivel nao volta a um modelo: o que so o rotulo pega passaria pelo sanitizador.
 */
async function previousExchange(ctx: TurnContext, agents: readonly RoutingAgent[]): Promise<PreviousExchange | undefined> {
  const { run } = ctx;
  if (!run.conversationId) return undefined;
  const runs = await ctx.store.runs.list(run.userId, { conversationId: run.conversationId, kind: run.kind, order: "desc", limit: PREVIOUS_LOOKBACK });
  for (const earlier of runs) {
    const text = (earlier.payload as { text?: unknown } | null)?.text;
    if (earlier.id >= run.id || typeof text !== "string" || parseCompactCommand(text)) continue;
    if (earlier.error?.startsWith(SENSITIVE_DATA_ERROR)) return undefined;
    const decision = await recordedDecision(ctx, earlier.id);
    const agent = decision?.agent;
    // O nome de hoje, pelo id, para casar com a lista; o do agente que sumiu e o da epoca.
    const responder = agent ? (agents.find((current) => current.id === agent.id)?.name ?? cleanForModel(agent.name)) : destinationResponder(decision?.destination);
    return { request: cleanForModel(promptOf(text)), responder };
  }
  return undefined;
}

/** O agente escolhido como esta agora; removido enquanto o Roteador escolhia, responde a Conversa. */
async function confirmChoice(ctx: TurnContext, decision: RoutingDecision): Promise<RoutingDecision> {
  const chosen = decision.agent;
  if (!chosen) return decision;
  const current = (await readRoutingAgents(ctx.domain.database, ctx.run.userId)).find((agent) => agent.id === chosen.id);
  return current ? { ...decision, role: current.role, agent: portraitOf(current) } : conversationFallback(decision, "agent_removed");
}

async function decide(ctx: TurnContext, deps: Required<ResolveDestinationDeps>): Promise<RoutingDecision> {
  if (parseFallbackCommand(ctx.turn.text) !== null || hasEmailCommand(ctx.turn.text)) return forcedDecision("agent");

  await ctx.setPhase("routing");
  // A conversa com o Gmail segue sem agente: o Roteador nao os ve, para a decisao nao creditar quem nao vai responder.
  const agents = (await usesGmail(ctx)) ? [] : await readRoutingAgents(ctx.domain.database, ctx.run.userId);
  const previous = await previousExchange(ctx, agents);
  let decision: RoutingDecision;
  try {
    const complete = choiceWithRouter(deps.complete, () => ctx.routerCredential());
    decision = await decideRoute(
      { message: promptOf(ctx.turn.text), agents, ...(previous ? { previous } : {}) },
      { complete, clock: deps.clock, signal: ctx.signal },
    );
  } catch (error) {
    // O rotulo SENSIVEL do Roteador (o sanitizador ja rodou no handler): a execucao falha sem nova tentativa e o destino nao
    // e escolhido. Ele nao diz o tipo do dado.
    if (error instanceof SensitiveDataError) {
      await ctx.setPhase(null);
      throw new RunFailedError(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND), false);
    }
    throw error;
  }
  // A configuracao entrega o turno ao modo modelo; sem modelo que de para usar ela vai ao agente geral, que falha dizendo por que.
  if (decision.destination === "config" && !(await modelModeAvailable(ctx))) return conversationFallback(decision, "model_unavailable");
  return confirmChoice(ctx, decision);
}

const DECISION_LOG_PAGE = 500;

type RecordedDecision = AgentRunUpdateData<"routing.decision">;

/** A `routing.decision` que a execucao gravou (a primeira): a deste turno, numa nova tentativa, ou a de um anterior. */
export async function recordedDecision(ctx: TurnContext, runId: string = ctx.run.id): Promise<RecordedDecision | undefined> {
  for (let afterSeq = 0; ; ) {
    const page = await ctx.store.log.read(runId, { afterSeq, limit: DECISION_LOG_PAGE });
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
 * Com que acesso o agente geral roda este turno e, quando o Roteador escolheu um agente da pessoa, o retrato dele. Sem
 * decisao no log (o destino foi fixado de fora, nos testes) ou sem papel nela, a Conversa (`researcher`).
 */
export async function recordedResponder(ctx: TurnContext): Promise<{ role: AgentRole; agent?: RoutedAgent }> {
  const decision = await recordedDecision(ctx);
  return { role: decision?.role ?? FALLBACK_ROLE, ...(decision?.agent ? { agent: decision.agent } : {}) };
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
    // Antes do titulo: o agente com modelo proprio responde o turno inteiro com ele, e o gratis nao paga mais nada.
    await ctx.model.follow((await recordedDecision(ctx))?.agent);
    await ensureChatTitle(ctx);
    return destination;
  };
}
