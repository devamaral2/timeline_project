import type { RequestDto, RequestTurnDto, TaskSituation } from "@repo/contracts";
import type { CompatAgent, CompatConversation, CompatRun, RequestAppData, RequestSource } from "./ports";
import { newestFirst } from "./ordering";
import { LISTED_STANDALONE_RUN_KINDS, readMeta, type ConversationMeta } from "./request-shape";
import { isFinalRequestStatus } from "./status-map";
import { buildTurn, type TurnView } from "./turn-view";

export const DEFAULT_REQUEST_LIST_LIMIT = 20;
export const MAX_REQUEST_LIST_LIMIT = 50;
/** Quantas conversas a lista olha (as de atividade mais recente) antes de ordenar por criacao e cortar em `limit`. */
const CONVERSATION_SCAN_LIMIT = 200;
const TITLE_CHARS = 80;

/**
 * O resultado de procurar um pedido no `agents.db`. `found: false` nao diz que o pedido nao existe: diz que ele nao esta
 * aqui, e quem chama (D6 do plano da #352) tenta o armazenamento antigo, que ainda tem os pedidos criados antes da troca.
 * `not_in_agents_db`: nem conversa nem execucao do usuario com esse id; `not_a_request`: e uma execucao do usuario, mas de
 * um tipo que nao e pedido (`general-agent`, `deploy`...).
 */
export type RequestLookup =
  | { found: true; request: RequestDto }
  | { found: false; reason: "not_in_agents_db" | "not_a_request" };

/** O nome do pedido: o inicio do que o usuario pediu, numa linha (a mesma regra do armazenamento antigo). */
export function requestTitleOf(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length <= TITLE_CHARS ? line : `${line.slice(0, TITLE_CHARS - 1)}…`;
}

/** O que o usuario decidiu do pedido, so quando ele terminou; a conversa segue as flags de revisao, as outras ficam `to_review`. */
function situationOf(chat: boolean, status: TurnView["status"], meta: ConversationMeta): TaskSituation | undefined {
  if (!isFinalRequestStatus(status)) return undefined;
  if (meta.situation) return meta.situation;
  if (!chat) return "to_review";
  if (meta.bookmarked === true) return "bookmarked";
  return meta.skipReview !== false && status === "completed" ? "reviewed" : "to_review";
}

function turnDto(view: TurnView): RequestTurnDto {
  return {
    id: view.id,
    route: view.route,
    status: view.status,
    text: view.text ?? "",
    createdAt: view.createdAt.toISOString(),
    ...(view.finishedAt ? { finishedAt: view.finishedAt.toISOString() } : {}),
    steps: view.steps,
    entities: view.entities,
    ...(view.message ? { message: view.message } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
    ...(view.answeredBy ? { answeredBy: view.answeredBy } : {}),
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
    ...(view.message ? { message: view.message } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
  };
}

/**
 * `RequestDto` a partir do `agents.db` (conversas e execucoes) e do `app.db` (projeto, nomes e o que a execucao criou).
 * Puro: so conversa com as portas. O que a API de pedidos devolve hoje sai daqui para os pedidos novos; o armazenamento
 * antigo continua servindo os antigos (ver `dual-read.ts`).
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
   * Os pedidos do usuario, do mais novo (criado) para o mais antigo, sem `turns` nem `trace`: as conversas e as execucoes
   * avulsas de voz, edicao e alimento. A execucao agendada fica fora (so aparece dentro da tarefa agendada, ADR 0036).
   */
  async list(userId: string, options: { limit?: number } = {}): Promise<RequestDto[]> {
    const limit = Math.min(Math.max(1, options.limit ?? DEFAULT_REQUEST_LIST_LIMIT), MAX_REQUEST_LIST_LIMIT);
    const [conversations, runs] = await Promise.all([
      this.source.listConversations(userId, CONVERSATION_SCAN_LIMIT),
      this.source.listStandaloneRuns(userId, LISTED_STANDALONE_RUN_KINDS, limit),
    ]);
    const items = await Promise.all([
      ...conversations.map((conversation) => this.conversationDto(conversation, false)),
      ...runs.map((run) => this.runDto(run, false)),
    ]);
    return items.filter((item): item is RequestDto => item !== undefined).sort(newestFirst).slice(0, limit);
  }

  private async agentOf(run: CompatRun): Promise<CompatAgent | undefined> {
    return run.agentId ? this.source.getAgent(run.userId, run.agentId) : undefined;
  }

  private async viewOf(run: CompatRun, withTrace: boolean): Promise<TurnView | undefined> {
    const [updates, agent] = await Promise.all([this.source.readUpdates(run.userId, run.id), this.agentOf(run)]);
    return buildTurn({ run, updates, ...(agent ? { agent } : {}), withTrace }, this.app);
  }

  private async conversationDto(conversation: CompatConversation, detailed: boolean): Promise<RequestDto> {
    const runs = detailed
      ? await this.source.turnsOf(conversation.userId, conversation.id)
      : [await this.source.lastTurnOf(conversation.userId, conversation.id)].filter((run): run is CompatRun => run !== undefined);
    const views = (await Promise.all(runs.map((run) => this.viewOf(run, detailed)))).filter((view): view is TurnView => view !== undefined);
    const last = views.at(-1);
    const meta = readMeta(conversation.meta);
    const project = await this.app.project(conversation.userId, conversation.projectId);
    const route = last?.route ?? (conversation.kind === "local" ? "local" : "model");
    const status = last?.status ?? "queued";
    const situation = situationOf(true, status, meta);
    const localSessionId = conversation.kind === "local" ? conversation.externalKey ?? meta.localSessionId : undefined;
    const model = meta.model ?? last?.model;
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
      skipReview: meta.skipReview !== false && meta.bookmarked !== true,
      bookmarked: meta.bookmarked === true,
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
    const situation = view.shape.kind === "cron_run" ? undefined : situationOf(false, view.status, meta);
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
