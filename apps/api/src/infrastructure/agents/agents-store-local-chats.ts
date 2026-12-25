import type { AgentRun, AgentsStore } from "@repo/agents/store";
import {
  isOpenAgentRun, type LocalChatReport, type LocalChatReportResult, type LocalChatTurnReport, type LocalChatTurnStatus, type LocalProgram,
} from "@repo/contracts";
import { ProjectNotFoundError, type ProjectQuery } from "@repo/domain";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { localTurnStateOf, localTurnStatusOf } from "../../api-core/local-chat/local-turn-state";
import type { LocalChats, LocalConversationState } from "../../api-core/local-chat/local-chats";
import { localChatTitleOf } from "../../api-core/local-chat/local-chat-title";

/** O tipo da execucao de um turno local, o do contrato (`agentRunPayloadSchemas`). */
const TURN_KIND = "local-chat-turn";
const CONVERSATION_KIND = "local";

/** Por que o turno ficou `failed` ou `interrupted`: o desktop e quem sabe, a API so guarda o codigo que o pedido mostra. */
const FAILED_ERROR = "internal: the local turn ended as failed on the desktop";
const INTERRUPTED_ERROR = "unavailable: the desktop reported the turn as interrupted";

/**
 * A chave externa da conversa e a do turno: dois programas podem repetir um id, entao ele vem com o programa na frente (o
 * nome do programa nao tem `:`, o id pode ter).
 */
const externalKeyOf = (program: LocalProgram, id: string): string => `${program}:${id}`;

/** Os estados de um turno que o desktop relata: abertos (`preparing`, `running`, `waiting`) e finais. */
const isOpenTurn = (status: LocalChatTurnStatus): boolean => status === "preparing" || status === "running" || status === "waiting";
const isFinalTurn = (status: LocalChatTurnStatus): boolean => !isOpenTurn(status);

/**
 * O que o desktop pode relatar de um turno da conversa local (ADR 0032), a partir do status que a API guarda dele. Um
 * turno final esta fechado para sempre: o relato atrasado nao o reabre. De um turno aberto vale ir a um final (o Esc, o
 * processo que morre) ou a um estado aberto que nao seja `preparing`: um turno aberto nunca volta a `preparing`.
 */
function canReportLocalTurn(from: LocalChatTurnStatus, to: LocalChatTurnStatus): boolean {
  if (!isOpenTurn(from)) return false;
  if (isFinalTurn(to)) return true;
  return isOpenTurn(to) && to !== "preparing";
}

const isOpen = (run: Pick<AgentRun, "status">): boolean => isOpenAgentRun(run.status);

/** O que a conversa ja tem dentro de um relato: o titulo vale o que o relato mudou, e as execucoes escritas contam como relato. */
interface Report {
  userId: string;
  program: LocalProgram;
  conversationId: string;
  projectId: string | null;
  title: string | null;
  written: Set<string>;
}

/**
 * O chat local sobre o `agents.db` (S24 da #354): uma conversa `kind=local` por programa e sessao (`external_key` =
 * `programa:sessao`) e uma execucao `local-chat-turn` por turno (`external_key` = `programa:id` que o desktop escolheu),
 * gravadas com `recordRun`, sem job. O programa fica no `meta` da conversa e de cada execucao. O status que o desktop relata fica no status da execucao mais a fase (`local-turn-state.ts`); o fim
 * grava a resposta, o rastro, o modelo e o uso no `payload`, que o modelo de leitura dos pedidos (S19) le. O `app.db` nao
 * recebe linha nenhuma. O relato nao e uma transacao so (a API nao tem o banco, so o `AgentsStore`), mas cada passo e
 * idempotente: repetir o relato refaz o que faltou e nunca duplica nem reabre.
 */
export class AgentsStoreLocalChats implements LocalChats {
  constructor(
    private readonly store: AgentsStore,
    private readonly projects: Pick<ProjectQuery, "find">,
  ) {}

  async report(input: Parameters<LocalChats["report"]>[0]): Promise<LocalChatReportResult> {
    const { userId, sessionId, report } = input;
    const found = await this.store.conversations.findByExternalKey(userId, CONVERSATION_KIND, externalKeyOf(report.program, sessionId));
    const { conversation, created } = found ? { conversation: found, created: false } : await this.create(userId, sessionId, report);
    const context: Report = {
      userId, program: report.program, conversationId: conversation.id, projectId: conversation.projectId, title: conversation.title,
      written: new Set(),
    };

    const turns: LocalChatReportResult["turns"] = [];
    for (const turn of report.turns) turns.push({ id: turn.id, status: await this.apply(context, turn) });
    if (report.title) await this.retitle(context, report.title);
    await this.heartbeat(context);
    return { taskId: conversation.id, created, turns };
  }

  /** O que a API sabe da conversa local: o programa, a sessao, o computador que a guarda e o turno aberto, se ha. */
  async conversationOf(input: { userId: string; conversationId: string }): Promise<LocalConversationState | undefined> {
    const conversation = await this.store.conversations.get(input.conversationId, input.userId);
    if (!conversation || conversation.kind !== CONVERSATION_KIND) return undefined;
    const meta = conversation.meta as { program?: unknown; localSessionId?: unknown; machineId?: unknown };
    if (typeof meta.program !== "string" || typeof meta.localSessionId !== "string") return undefined;
    const open = (await this.openRuns({ userId: input.userId, conversationId: conversation.id })).at(0);
    const openTurnId = (open?.meta as { turnId?: unknown } | undefined)?.turnId;
    return {
      conversationId: conversation.id,
      program: meta.program as LocalProgram,
      sessionId: meta.localSessionId,
      machineId: typeof meta.machineId === "string" ? meta.machineId : null,
      projectId: conversation.projectId,
      ...(open && typeof openTurnId === "string" ? { openTurn: { id: openTurnId, status: localTurnStatusOf(open) } } : {}),
    };
  }

  /**
   * Fecha, do lado da API, o turno aberto de um `local-model` que o computador nao vai (ou nao quis) rodar: a ordem venceu, foi
   * cancelada ou a pessoa pediu para parar. O texto que o modelo ja escreveu fica como resposta do `cancelled`; no `failed`, o texto
   * e o motivo, que a pessoa le. Um turno ja fechado nunca e reaberto nem trocado.
   */
  async closeTurn(input: Parameters<LocalChats["closeTurn"]>[0]): Promise<LocalChatTurnStatus | undefined> {
    const { userId, conversationId, turnId, status, text } = input;
    const conversation = await this.store.conversations.get(conversationId, userId);
    if (!conversation || conversation.kind !== CONVERSATION_KIND) return undefined;
    const run = await this.store.runs.findByExternalKey(userId, TURN_KIND, externalKeyOf("local-model", turnId));
    if (!run || run.conversationId !== conversation.id) return undefined;
    if (!isOpen(run)) return localTurnStatusOf(run);
    const payload = (run.payload ?? {}) as { message?: unknown; model?: unknown; draft?: unknown };
    const answer = status === "failed" ? text : typeof payload.draft === "string" && payload.draft ? payload.draft : text;
    const context: Report = {
      userId, program: "local-model", conversationId: conversation.id, projectId: conversation.projectId, title: conversation.title, written: new Set(),
    };
    const report: LocalChatTurnReport = {
      id: turnId, message: typeof payload.message === "string" ? payload.message : "", status,
      ...(answer ? { answer } : {}), ...(typeof payload.model === "string" ? { model: payload.model } : {}),
      finishedAt: new Date().toISOString(),
    };
    return this.advance(context, run, report);
  }

  private async create(userId: string, sessionId: string, report: LocalChatReport) {
    if (!report.projectId) throw new InvalidInputError("projectId is required on the first report of a local chat");
    if (!(await this.projects.find(userId, report.projectId))) throw new ProjectNotFoundError();
    const first = report.turns[0] as LocalChatTurnReport;
    return this.store.conversations.create({
      userId, kind: CONVERSATION_KIND, externalKey: externalKeyOf(report.program, sessionId), projectId: report.projectId,
      title: report.title?.trim() || localChatTitleOf(first.message),
      // A sessao crua e o que o desktop de origem usa para retomar.
      // O computador que guarda o historico (`local-model`, ADR 0093): so a primeira chamada o define.
      meta: { program: report.program, localSessionId: sessionId, ...(report.machineId ? { machineId: report.machineId } : {}) },
    });
  }

  /** O turno do relato: novo, aberto ou fechado. Devolve o status que a API guarda dele depois do relato. */
  private async apply(context: Report, turn: LocalChatTurnReport): Promise<LocalChatTurnStatus> {
    const existing = await this.store.runs.findByExternalKey(context.userId, TURN_KIND, externalKeyOf(context.program, turn.id));
    if (!existing) return this.open(context, turn);
    if (existing.conversationId !== context.conversationId) throw new InvalidInputError("turn id already belongs to another conversation");
    return this.advance(context, existing, turn);
  }

  /**
   * Um turno novo: a execucao e gravada primeiro (e idempotente pelo id do turno) e so quem a criou fecha o que ainda estava
   * aberto, interrompido (o desktop so abre um turno por vez). Assim o relato que perdeu a corrida para outro do mesmo
   * turno nao interrompe o turno que o outro acabou de abrir.
   */
  private async open(context: Report, turn: LocalChatTurnReport): Promise<LocalChatTurnStatus> {
    const state = localTurnStateOf(turn.status);
    const final = isFinalTurn(turn.status);
    const { run, created } = await this.store.recordRun({
      userId: context.userId,
      kind: TURN_KIND,
      externalKey: externalKeyOf(context.program, turn.id),
      conversationId: context.conversationId,
      ...(context.projectId ? { projectId: context.projectId } : {}),
      status: state.status,
      phase: state.phase,
      payload: final ? finalPayload(turn) : openPayload(turn),
      meta: { turnId: turn.id, route: "local", program: context.program },
      ...(final && turn.answer ? { result: { text: turn.answer } } : {}),
      ...(final && errorOf(turn.status) ? { error: errorOf(turn.status) } : {}),
      ...(turn.startedAt ? { startedAt: new Date(turn.startedAt) } : {}),
      ...(final && turn.finishedAt ? { finishedAt: new Date(turn.finishedAt) } : {}),
    });
    context.written.add(run.id);
    // Dois relatos do mesmo turno novo ao mesmo tempo: o que perdeu a corrida e relato de turno que ja existe.
    if (!created) return this.advance(context, run, turn);
    for (const other of await this.openRuns(context)) {
      if (other.id === run.id) continue;
      await this.store.settleRun(other.id, { status: "failed", phase: "interrupted", error: INTERRUPTED_ERROR }, { userId: context.userId });
    }
    // A decisao sobre a thread de uma conversa que terminou nao vale para o turno novo: a pessoa voltou a ela, e ela volta a esperar revisao.
    await this.store.threads.setSituation(context.conversationId, "awaiting_review", context.userId);
    return turn.status;
  }

  private async advance(context: Report, run: AgentRun, turn: LocalChatTurnReport): Promise<LocalChatTurnStatus> {
    const current = localTurnStatusOf(run);
    if (!isOpen(run)) return current;

    await this.rewriteOpen(context, run, turn);
    if (turn.status === current || !canReportLocalTurn(current, turn.status)) return current;
    const state = localTurnStateOf(turn.status);
    if (isFinalTurn(turn.status)) {
      const settled = await this.store.settleRun(run.id, {
        status: state.status as "succeeded" | "failed" | "cancelled",
        phase: state.phase,
        payload: finalPayload(turn),
        ...(turn.answer ? { result: { text: turn.answer } } : {}),
        ...(errorOf(turn.status) ? { error: errorOf(turn.status) } : {}),
        ...(turn.finishedAt ? { finishedAt: new Date(turn.finishedAt) } : {}),
      }, { userId: context.userId });
      context.written.add(run.id);
      return settled && !settled.settled ? localTurnStatusOf(settled.run) : turn.status;
    }
    await this.store.runs.update(run.id, { status: state.status as "queued" | "running", phase: state.phase }, { userId: context.userId });
    context.written.add(run.id);
    return turn.status;
  }

  /**
   * O turno aberto aceita a mensagem nova (o Claude Code junta num so turno as mensagens que esperavam na fila, e o desktop
   * relata o texto inteiro) e o modelo, quando o programa so o diz depois de comecar. O titulo por codigo, se ainda e o da
   * conversa, acompanha a primeira mensagem.
   */
  private async rewriteOpen(context: Report, run: AgentRun, turn: LocalChatTurnReport): Promise<void> {
    const payload = (run.payload ?? {}) as { message?: unknown; model?: unknown; draft?: unknown };
    const { message, model, draft } = openPayload(turn);
    // O rascunho so acompanha o relato de um turno ainda aberto: o fim troca o payload inteiro pelo final.
    const draftChanged = isOpenTurn(turn.status) && draft !== undefined && payload.draft !== draft;
    if (payload.message === message && (!model || payload.model === model) && !draftChanged) return;
    await this.store.runs.setPayload(run.id, {
      ...payload, message, ...(model ? { model } : {}), ...(isOpenTurn(turn.status) && draft !== undefined ? { draft } : {}),
    }, { userId: context.userId });
    context.written.add(run.id);
    if (payload.message === message) return;
    const first = await this.firstTurn(context);
    if (first?.id !== run.id || typeof payload.message !== "string") return;
    if (context.title !== localChatTitleOf(payload.message)) return;
    context.title = localChatTitleOf(message);
    await this.store.conversations.update(context.conversationId, { title: context.title }, context.userId);
  }

  private async firstTurn(context: Report): Promise<AgentRun | undefined> {
    const [first] = await this.store.runs.list(context.userId, { conversationId: context.conversationId, kind: TURN_KIND, order: "asc", limit: 1 });
    return first;
  }

  /** O titulo curto do desktop so vale enquanto o nome ainda e o por codigo: o que a pessoa deu vale mais. */
  private async retitle(context: Report, title: string): Promise<void> {
    const trimmed = title.trim();
    const first = await this.firstTurn(context);
    const message = (first?.payload as { message?: unknown } | undefined)?.message;
    if (!trimmed || typeof message !== "string" || context.title !== localChatTitleOf(message)) return;
    context.title = trimmed;
    await this.store.conversations.update(context.conversationId, { title: trimmed }, context.userId);
  }

  /** Todo relato e sinal de vida, ate o que nao muda nada: o do turno aberto (o que a varredura le) e o da conversa. */
  private async heartbeat(context: Report): Promise<void> {
    for (const run of await this.openRuns(context)) {
      if (!context.written.has(run.id)) await this.store.runs.update(run.id, {}, { userId: context.userId });
    }
    await this.store.conversations.update(context.conversationId, {}, context.userId);
  }

  private async openRuns(context: Pick<Report, "userId" | "conversationId">): Promise<AgentRun[]> {
    const runs = await this.store.runs.list(context.userId, { conversationId: context.conversationId, kind: TURN_KIND, order: "desc", limit: 50 });
    return runs.filter(isOpen);
  }
}

/** O que um turno ainda aberto guarda: a mensagem, o modelo quando ja se sabe e o texto que o modelo escreveu ate agora (`draft`). */
function openPayload(turn: LocalChatTurnReport) {
  return { message: turn.message, ...(turn.model ? { model: turn.model } : {}), ...(turn.answer ? { draft: turn.answer } : {}) };
}

/** O que o desktop relatou do fim do turno: a mensagem, a resposta, o rastro, o modelo, o esforco e o uso. */
function finalPayload(turn: LocalChatTurnReport) {
  return {
    message: turn.message,
    ...(turn.answer ? { answer: turn.answer } : {}),
    ...(turn.trace ? { trace: turn.trace } : {}),
    ...(turn.model ? { model: turn.model } : {}),
    ...(turn.effort ? { effort: turn.effort } : {}),
    ...(turn.usage ? { usage: turn.usage } : {}),
  };
}

function errorOf(status: LocalChatTurnStatus): string | undefined {
  if (status === "failed") return FAILED_ERROR;
  if (status === "interrupted") return INTERRUPTED_ERROR;
  return undefined;
}
