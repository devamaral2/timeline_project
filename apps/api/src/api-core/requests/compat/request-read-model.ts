import type { RequestDto, RequestTurnDto, TaskSituation, ThreadSituation } from "@repo/contracts";
import type { CompatAgent, CompatConversation, CompatRun, RequestAppData, RequestSource } from "./ports";
import { mostActive, mostRecentlyActive } from "./ordering";
import { LISTED_STANDALONE_RUN_KINDS, readMeta } from "./request-shape";
import { isFinalRequestStatus } from "./status-map";
import { buildTurn, type TurnView } from "./turn-view";

export const DEFAULT_REQUEST_LIST_LIMIT = 20;
export const MAX_REQUEST_LIST_LIMIT = 50;
/** Quantas linhas do log a lista le do ultimo turno de cada pedido (o suficiente para o resumo; o detalhe le mais). */
export const LIST_UPDATE_LIMIT = 1000;
/** Quantos turnos (os mais recentes) o detalhe de uma conversa devolve. */
export const DETAIL_TURN_LIMIT = 200;
/** Quantas linhas do log o detalhe le de cada turno. */
export const DETAIL_UPDATE_LIMIT = 10_000;
const TITLE_CHARS = 80;

/**
 * O resultado de procurar um pedido no `agents.db`. `found: false`: o pedido nao esta aqui, e a rota responde 404.
 * `not_in_agents_db`: nem conversa nem execucao do usuario com esse id; `not_a_request`: e uma execucao do usuario, mas de
 * um tipo que nao e pedido (`general-agent`, `deploy`...).
 */
export type RequestLookup =
  | { found: true; request: RequestDto }
  | { found: false; reason: "not_in_agents_db" | "not_a_request" };

/** O nome do pedido: o inicio do que o usuario pediu, numa linha. */
export function requestTitleOf(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length <= TITLE_CHARS ? line : `${line.slice(0, TITLE_CHARS - 1)}…`;
}

/**
 * A situacao do pedido na linguagem antiga (`TaskSituation`), so quando ele terminou: a decisao da pessoa na thread (Aguardando
 * revisao, Reservadas, Finalizadas). Toda thread tem uma (a linha antiga sem situacao ja vem como Aguardando revisao), entao o
 * pedido que terminou espera revisao ate a pessoa decidir.
 */
function situationOf(status: TurnView["status"], thread: ThreadSituation): TaskSituation | undefined {
  if (!isFinalRequestStatus(status)) return undefined;
  return thread === "awaiting_review" ? "to_review" : thread === "reserved" ? "bookmarked" : "reviewed";
}

function turnDto(view: TurnView): RequestTurnDto {
  return {
    id: view.id,
    runId: view.run.id,
    route: view.route,
    status: view.status,
    text: view.text ?? "",
    createdAt: view.createdAt.toISOString(),
    ...(view.finishedAt ? { finishedAt: view.finishedAt.toISOString() } : {}),
    steps: view.steps,
    entities: view.entities,
    ...(view.scheduledTasks ? { scheduledTasks: view.scheduledTasks } : {}),
    ...(view.message ? { message: view.message } : {}),
    ...(view.draft ? { draft: view.draft } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
    ...(view.answeredBy ? { answeredBy: view.answeredBy } : {}),
    ...(view.agent ? { agent: view.agent } : {}),
    ...(view.options ? { options: view.options } : {}),
    ...(view.answerTo ? { answerTo: view.answerTo } : {}),
    ...(view.continuation ? { continuation: view.continuation } : {}),
    ...(view.cache ? { cache: view.cache } : {}),
  };
}

/** O que o pedido espelha do ultimo turno (ou da execucao avulsa): tudo o que o `RequestDto` repete do turno. */
function mirrorOf(view: TurnView) {
  return {
    route: view.route,
    status: view.status,
    ...(view.text ? { text: view.text } : {}),
    steps: view.steps,
    entities: view.entities,
    ...(view.scheduledTasks ? { scheduledTasks: view.scheduledTasks } : {}),
    ...(view.message ? { message: view.message } : {}),
    ...(view.draft ? { draft: view.draft } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
    ...(view.options ? { options: view.options } : {}),
    ...(view.cache ? { cache: view.cache } : {}),
  };
}

/**
 * `RequestDto` a partir do `agents.db` (conversas e execucoes) e do `app.db` (projeto, nomes e o que a execucao criou).
 * Puro: so conversa com as portas. O que a API de pedidos devolve sai daqui.
 */
export class RequestReadModel {
  constructor(
    private readonly source: RequestSource,
    private readonly app: RequestAppData,
  ) {}

  /**
   * Um pedido pelo id: o de uma conversa (a conversa inteira, com os turnos) ou o de uma execucao avulsa (voz, edicao,
   * alimento, execucao agendada). O id de uma execucao que e turno de conversa devolve a conversa dela.
   */
  async get(userId: string, id: string): Promise<RequestLookup> {
    const conversation = await this.source.getConversation(userId, id);
    if (conversation) return { found: true, request: await this.conversationDto(conversation, true) };
    const run = await this.source.getRun(userId, id);
    if (!run) return { found: false, reason: "not_in_agents_db" };
    if (run.conversationId) {
      const owner = await this.source.getConversation(userId, run.conversationId);
      if (owner) return { found: true, request: await this.conversationDto(owner, true) };
    }
    const request = await this.runDto(run, true);
    return request ? { found: true, request } : { found: false, reason: "not_a_request" };
  }

  /**
   * Os pedidos do usuario, do de atividade mais recente para o mais antigo, sem `turns` nem `trace`: as conversas e as
   * execucoes avulsas de voz, edicao e alimento. A conversa velha com um turno novo fica na janela. A execucao agendada
   * fica fora (so aparece dentro da tarefa agendada, ADR 0036). So os `limit` pedidos mais ativos sao montados, e de cada
   * um a lista le ate `LIST_UPDATE_LIMIT` linhas do log do ultimo turno.
   */
  async list(userId: string, options: { limit?: number } = {}): Promise<RequestDto[]> {
    const limit = Math.min(Math.max(1, options.limit ?? DEFAULT_REQUEST_LIST_LIMIT), MAX_REQUEST_LIST_LIMIT);
    const [conversations, runs] = await Promise.all([
      this.source.listConversations(userId, limit),
      this.source.listStandaloneRuns(userId, LISTED_STANDALONE_RUN_KINDS, limit),
    ]);
    const window = [
      ...conversations.map((conversation) => ({ updatedAt: conversation.updatedAt, id: conversation.id, build: () => this.conversationDto(conversation, false) })),
      ...runs.map((run) => ({ updatedAt: run.updatedAt, id: run.id, build: () => this.runDto(run, false) })),
    ].sort(mostActive).slice(0, limit);
    const items = await Promise.all(window.map((entry) => entry.build()));
    return items.filter((item): item is RequestDto => item !== undefined).sort(mostRecentlyActive).slice(0, limit);
  }

  private async agentOf(run: CompatRun): Promise<CompatAgent | undefined> {
    return run.agentId ? this.source.getAgent(run.userId, run.agentId) : undefined;
  }

  private async viewOf(run: CompatRun, withTrace: boolean): Promise<TurnView | undefined> {
    const maxEntries = withTrace ? DETAIL_UPDATE_LIMIT : LIST_UPDATE_LIMIT;
    // O cartao das tarefas agendadas e do detalhe: a lista de pedidos nao o mostra.
    const [updates, agent, scheduledTasks] = await Promise.all([
      this.source.readUpdates(run.userId, run.id, { maxEntries }),
      this.agentOf(run),
      withTrace ? this.source.scheduledTasksCreatedBy(run.userId, run.id) : undefined,
    ]);
    return buildTurn({ run, updates, ...(agent ? { agent } : {}), ...(scheduledTasks ? { scheduledTasks } : {}), withTrace }, this.app);
  }

  private async conversationDto(conversation: CompatConversation, detailed: boolean): Promise<RequestDto> {
    const runs = detailed
      ? await this.source.turnsOf(conversation.userId, conversation.id, DETAIL_TURN_LIMIT)
      : [await this.source.lastTurnOf(conversation.userId, conversation.id)].filter((run): run is CompatRun => run !== undefined);
    const views = (await Promise.all(runs.map((run) => this.viewOf(run, detailed)))).filter((view): view is TurnView => view !== undefined);
    const last = views.at(-1);
    const meta = readMeta(conversation.meta);
    const project = await this.app.project(conversation.userId, conversation.projectId);
    const route = last?.route ?? (conversation.kind === "local" ? "local" : "model");
    const status = last?.status ?? "queued";
    const situation = situationOf(status, conversation.threadSituation);
    const localSessionId = conversation.kind === "local" ? meta.localSessionId : undefined;
    const model = meta.model ?? last?.model;
    // O computador que guarda o historico da conversa `local-model`: so com ele a conversa pode ser continuada do web (ADR 0093).
    const localMachine = last?.local?.program === "local-model" && meta.machineId ? await this.app.machine(conversation.userId, meta.machineId) : undefined;
    // O titulo provisorio nasce da primeira mensagem; a lista, que so le o ultimo turno, usa o texto dele.
    const firstText = views[0]?.text ?? "";
    const updatedAt = last && last.run.updatedAt > conversation.updatedAt ? last.run.updatedAt : conversation.updatedAt;
    return {
      id: conversation.id,
      kind: "chat",
      ...(last ? mirrorOf(last) : { route, status, steps: [], entities: [] }),
      title: conversation.title ?? meta.title ?? (requestTitleOf(firstText) || "Conversa"),
      project,
      ...(situation ? { situation } : {}),
      ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
      ...(last ? { turnId: last.id } : {}),
      ...(localSessionId ? { localSessionId } : {}),
      ...(last?.local ? { local: last.local } : {}),
      ...(localMachine ? { localMachine } : {}),
      skipReview: conversation.threadSituation !== "awaiting_review" && conversation.threadSituation !== "reserved",
      bookmarked: conversation.threadSituation === "reserved",
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
      ...(model ? { model } : {}),
      ...(detailed ? { turns: views.map(turnDto) } : {}),
    };
  }

  private async runDto(run: CompatRun, detailed: boolean): Promise<RequestDto | undefined> {
    const view = await this.viewOf(run, detailed);
    if (!view) return undefined;
    const agent = view.shape.kind === "cron_run" ? await this.agentOf(run) : undefined;
    const meta = readMeta(run.meta);
    const situation = view.shape.kind === "cron_run" ? undefined : situationOf(view.status, run.threadSituation);
    const title = agent?.name ?? meta.title ?? view.title ?? (requestTitleOf(view.text ?? "") || "Pedido");
    return {
      id: run.id,
      kind: view.shape.kind,
      ...mirrorOf(view),
      title,
      project: await this.app.project(run.userId, run.projectId),
      ...(situation ? { situation } : {}),
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
      ...(view.model ? { model: view.model } : {}),
    };
  }
}
