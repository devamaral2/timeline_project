import { RunFailedError } from "@repo/agents";
import { CONTENT_RULE } from "@repo/runtime/content-frame";
import type { AgentRun } from "@repo/agents/store";
import { type AgentRole, type AgentRunUpdateData, FALLBACK_ROLE, parseAgentRunUpdateData, type RoutedAgent } from "@repo/contracts/agent-runs";
import {
  type AnsweredQuestion,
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
  type RoutingDeps,
  type RoutingInput,
  type SchemaCompletion,
  SensitiveDataError,
  toRunUpdate,
} from "@repo/routing";
import { SENSITIVE_DATA_ERROR, sensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { choiceWithRouter } from "../model-choice/router-model";
import { cleanForModel } from "../sensitive-data/sensitive-data";
import { ASK_USER_META_KEY } from "./ask-user/ask-user";
import { type CalledCommand, calledCommand } from "./called-command";
import { hasEmailCommand, parseCompactCommand, parseFallbackCommand, promptOf } from "./commands";
import type { TurnContext } from "./destination";
import { usesGmail } from "./gmail";
import { readRoutingAgents } from "./routing-agents";
import { ensureChatTitle } from "./title/chat-title";

/** O nome de quem responde no agente geral sem agente da pessoa. */
const CONVERSATION_NAME = "Conversa";
/**
 * Quantas execucoes da conversa se olham para achar o pedido anterior e a pergunta em aberto, que atravessa os `/compact` e os
 * turnos que falharam ou foram cancelados.
 */
const PREVIOUS_LOOKBACK = 100;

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

const withRule = <Request extends { system: string }>(request: Request): Request => ({ ...request, system: `${request.system}\n\n${CONTENT_RULE}` });

/**
 * O Roteador como o worker o chama: com a regra do conteudo de fora no sistema (ADR 0080). `packages/routing` nao importa o
 * pacote de agentes, entao quem a poe e o worker (e a avaliacao de modelo, para medir o que roda em producao).
 */
export const withContentRule =
  (complete: ChoiceCompletion): ChoiceCompletion =>
  (request) =>
    complete(withRule(request));

/** A mesma regra na segunda chamada do Roteador, a que escreve a pergunta. */
export const withContentRuleOnQuestion =
  (complete: SchemaCompletion): SchemaCompletion =>
  (request) =>
    complete(withRule(request));

/** O rotulo do destino do app que atendeu o turno (consulta, registro ou config); no agente geral, a Conversa. */
function destinationResponder(destination: RecordedDecision["destination"] | undefined): string {
  const label = ROUTER_LABEL_NAMES.find((name) => {
    const to = ROUTER_LABELS[name];
    return "destination" in to && to.destination !== "agent" && to.destination === destination;
  });
  return label ?? CONVERSATION_NAME;
}

/** Um turno anterior da conversa: a execucao, o texto da pessoa e o que o Roteador decidiu nele. */
interface EarlierTurn {
  run: AgentRun;
  text: string;
  decision: RecordedDecision | undefined;
}

/**
 * O turno logo antes deste na conversa e o ultimo que nao falhou nem foi cancelado (o mesmo, em geral): e nele que uma
 * pergunta segue em aberto. Os `/compact` no meio nao contam.
 */
async function earlierTurns(ctx: TurnContext): Promise<{ last?: EarlierTurn; standing?: EarlierTurn }> {
  const { run } = ctx;
  if (!run.conversationId) return {};
  const runs = await ctx.store.runs.list(run.userId, { conversationId: run.conversationId, kind: run.kind, order: "desc", limit: PREVIOUS_LOOKBACK });
  // O turno de continuacao (ADR 0095) nao traz um pedido da pessoa: o dele e o do turno que ele continua.
  const requestOf = (earlier: AgentRun): unknown => {
    const payload = earlier.payload as { text?: unknown; continues?: unknown } | null;
    const continued = payload?.continues === undefined ? undefined : runs.find((candidate) => candidate.id === payload.continues);
    return continued ? requestOf(continued) : payload?.text;
  };
  const turns = runs.flatMap((earlier) => {
    const text = requestOf(earlier);
    return earlier.id >= run.id || typeof text !== "string" || parseCompactCommand(text) ? [] : [{ run: earlier, text }];
  });
  const read = async (turn: (typeof turns)[number] | undefined): Promise<EarlierTurn | undefined> =>
    turn && { ...turn, decision: await recordedDecision(ctx, turn.run.id) };
  return { last: await read(turns[0]), standing: await read(turns.find((turn) => turn.run.status !== "failed" && turn.run.status !== "cancelled")) };
}

/** O nome de hoje do agente, pelo id, para casar com a lista do Roteador; o do agente que sumiu e o da epoca. */
const currentName = (agent: { id: string; name: string }, agents: readonly RoutingAgent[]): string =>
  agents.find((current) => current.id === agent.id)?.name ?? cleanForModel(agent.name);

/**
 * O pedido anterior da conversa e o nome de quem o respondeu, para "continua" ficar com o mesmo agente. O recusado por
 * dado sensivel nao volta a um modelo: o que so o rotulo pega passaria pelo sanitizador.
 */
function previousExchange(earlier: EarlierTurn | undefined, agents: readonly RoutingAgent[]): PreviousExchange | undefined {
  if (!earlier || earlier.run.error?.startsWith(SENSITIVE_DATA_ERROR)) return undefined;
  const agent = earlier.decision?.agent;
  const responder = agent ? currentName(agent, agents) : destinationResponder(earlier.decision?.destination);
  return { request: cleanForModel(promptOf(earlier.text)), responder };
}

/**
 * A pergunta do Roteador que este turno responde, quando o ultimo turno que nao falhou acabou nela. So a ja fechada: quem responde fecha a execucao
 * ao enfileirar (ADR 0046), entao a que ainda espera resposta aqui e de uma pergunta que a mensagem, enviada antes, nao viu.
 */
function answeredQuestion(earlier: EarlierTurn | undefined, agents: readonly RoutingAgent[]): AnsweredQuestion | undefined {
  const question = earlier?.decision?.question;
  if (!question || earlier?.run.status !== "succeeded") return undefined;
  return {
    request: cleanForModel(promptOf(earlier.text)),
    question: question.text,
    options: question.options.map((option) => ({ text: option.text, responder: option.agent ? currentName(option.agent, agents) : CONVERSATION_NAME })),
  };
}

/** A decisao com o agente como esta agora; removido no meio do caminho, responde a Conversa. */
async function assignAgent(ctx: TurnContext, decision: RoutingDecision, agentId: string): Promise<RoutingDecision> {
  const current = (await readRoutingAgents(ctx.domain.database, ctx.run.userId)).find((agent) => agent.id === agentId);
  return current ? { ...decision, role: current.role, agent: portraitOf(current) } : conversationFallback(decision, "agent_removed");
}

/**
 * A opcao tocada vai direto a quem a atende, sem o Roteador, com o agente como esta agora. A referencia tem de ser de uma
 * pergunta desta conversa e desta pessoa (a API ja conferiu); fora disso o texto segue como uma resposta escrita. Na conversa
 * que passou a usar o Gmail a opcao segue sem agente, como todo pedido dela.
 */
async function chosenOption(ctx: TurnContext): Promise<RoutingDecision | undefined> {
  const { run } = ctx;
  const reference = ctx.turn.answerTo;
  if (!reference || !run.conversationId) return undefined;
  const asked = await ctx.store.runs.get(reference.runId, run.userId);
  if (asked?.conversationId !== run.conversationId) return undefined;
  const option = (await recordedDecision(ctx, asked.id))?.question?.options.find((candidate) => candidate.id === reference.optionId);
  if (!option) return undefined;
  const decision: RoutingDecision = { ...forcedDecision("agent"), replyTo: reference };
  if (!option.agent || (await usesGmail(ctx))) return decision;
  return assignAgent(ctx, decision, option.agent.id);
}

/** O turno que continua os pedidos de outro responde com quem os fez, sem o Roteador: o texto dele nao e um pedido. */
async function continuedDecision(ctx: TurnContext, runId: string): Promise<RoutingDecision> {
  const earlier = await recordedDecision(ctx, runId);
  const forced = forcedDecision("agent");
  if (earlier?.agent && !(await usesGmail(ctx))) return assignAgent(ctx, forced, earlier.agent.id);
  return earlier?.role ? { ...forced, role: earlier.role } : forced;
}

/** A chamada do Roteador neste turno: com a chave da pessoa, e a recusa por dado sensivel como erro da execucao. */
async function askRouter(ctx: TurnContext, deps: Required<ResolveDestinationDeps>, input: Omit<RoutingInput, "allowSensitive">, asking: Pick<RoutingDeps, "ask"> = {}): Promise<RoutingDecision> {
  try {
    return await decideRoute(
      { ...input, ...(ctx.turn.allowSensitive ? { allowSensitive: true } : {}) },
      {
        complete: withContentRule(choiceWithRouter(deps.complete, () => ctx.routerCredential())),
        ...asking,
        // O que o modelo escreveu leu o texto da pessoa: sai sem dado sensivel e sem as chaves da execucao.
        clean: (text) => ctx.keys.mask.text(cleanForModel(text)),
        clock: deps.clock,
        signal: ctx.signal,
      },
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
}

/** O motivo da decisao que veio do comando de uma skill ou de um servidor MCP. */
const COMMAND_REASON = "command";

/**
 * A mensagem que abre com o comando de uma skill ou de um servidor MCP vai a quem o tem (ADR 0106). Um agente so: direto a ele, sem
 * o Roteador. Varios: o Roteador escolhe, so entre eles e sem perguntar; sem resposta dele, quem respondeu por ultimo ou o
 * primeiro da lista. Nenhum, mas a Conversa o oferece: ela.
 */
async function commandDecision(ctx: TurnContext, deps: Required<ResolveDestinationDeps>, { command, argument }: CalledCommand): Promise<RoutingDecision> {
  const forced: RoutingDecision = { ...forcedDecision("agent"), reason: COMMAND_REASON };
  const agents = (await readRoutingAgents(ctx.domain.database, ctx.run.userId)).filter(({ id }) => command.agents.some((owner) => owner.id === id));
  const [first] = agents;
  if (!first) return forced;
  if (agents.length === 1) return { ...forced, role: first.role, agent: portraitOf(first) };

  await ctx.setPhase("routing");
  const { last } = await earlierTurns(ctx);
  const previous = previousExchange(last, agents);
  const decision = await askRouter(ctx, deps, { message: argument || promptOf(ctx.turn.text), agents, onlyAgents: true, ...(previous ? { previous } : {}) });
  if (decision.agent) return assignAgent(ctx, { ...decision, reason: COMMAND_REASON }, decision.agent.id);
  const responder = agents.find(({ id }) => id === last?.decision?.agent?.id) ?? first;
  return { ...decision, role: responder.role, agent: portraitOf(responder) };
}

async function decide(ctx: TurnContext, deps: Required<ResolveDestinationDeps>): Promise<RoutingDecision> {
  // Antes dos comandos: o texto de uma opcao nunca e lido como um.
  const chosen = await chosenOption(ctx);
  if (chosen) return chosen;
  if (parseFallbackCommand(ctx.turn.text) !== null || hasEmailCommand(ctx.turn.text)) return forcedDecision("agent");
  const gmail = await usesGmail(ctx);
  const called = gmail ? undefined : await calledCommand(ctx);
  if (called) return commandDecision(ctx, deps, called);

  await ctx.setPhase("routing");
  // A conversa com o Gmail segue sem agente: o Roteador nao os ve, para a decisao nao creditar quem nao vai responder.
  const agents = gmail ? [] : await readRoutingAgents(ctx.domain.database, ctx.run.userId);
  const { last, standing } = await earlierTurns(ctx);
  const answering = answeredQuestion(standing, agents);
  // Respondendo a uma pergunta, o pedido anterior e o dela: o texto de um turno que falhou depois nao vai como contexto.
  const previous = previousExchange(answering ? standing : last, agents);
  // So pergunta quem tem a quem perguntar e nunca duas vezes seguidas, seja a pergunta anterior do Roteador ou de um agente.
  const canAsk = ctx.run.conversationId !== null && !last?.run.meta[ASK_USER_META_KEY] && !standing?.run.meta[ASK_USER_META_KEY];
  const routed = await askRouter(
    ctx,
    deps,
    { message: promptOf(ctx.turn.text), agents, ...(previous ? { previous } : {}), ...(answering ? { answering } : {}) },
    canAsk ? { ask: withContentRuleOnQuestion(ctx.freeSchema) } : {},
  );
  const decision: RoutingDecision = answering && standing ? { ...routed, replyTo: { runId: standing.run.id } } : routed;
  // A configuracao entrega o turno ao modo modelo; sem modelo que de para usar ela vai ao agente geral, que falha dizendo por que.
  if (decision.destination === "config" && !(await modelModeAvailable(ctx))) return conversationFallback(decision, "model_unavailable");
  return decision.agent ? assignAgent(ctx, decision, decision.agent.id) : decision;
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

/**
 * O turno responde a pergunta do Roteador: o texto dele sozinho nao diz o pedido, entao quem le so o texto (o caminho rapido
 * do banco) fica de fora e quem responde le o pedido original na conversa.
 */
export async function answersRouterQuestion(ctx: TurnContext): Promise<boolean> {
  return (await recordedDecision(ctx))?.replyTo !== undefined;
}

/** O pedido original que este turno responde, quando o anterior acabou numa pergunta do Roteador. */
export async function answeredRequest(ctx: TurnContext): Promise<string | undefined> {
  const runId = (await recordedDecision(ctx))?.replyTo?.runId;
  if (!runId) return undefined;
  const text = ((await ctx.store.runs.get(runId, ctx.run.userId))?.payload as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? promptOf(text) : undefined;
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
 * roteadora); a de passos passa pela roteadora (`decideRoute`), ou pelo prefixo `fallback:` e pelo comando de um agente so, que a pulam, e a decisao fica no
 * log como `routing.decision` (`toRunUpdate`). Query, escrita, configuracao, agente geral e a pergunta (`ask`) sao os nomes da decisao. O titulo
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
    const decision = ctx.turn.continues ? await continuedDecision(ctx, ctx.turn.continues) : await decide(ctx, resolved);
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
