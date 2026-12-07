import type { AgentTraceEntryDto, LocalChatReport, LocalChatReportResult, LocalChatTurnReport, LocalChatTurnStatus } from "@repo/contracts";
import { c, NOW, rowDecoder, sql } from "@repo/sqlite";
import { InvalidInputError } from "../../../api-core/agent/errors/agent.errors";
import type { LocalChats } from "../../../api-core/local-chat/local-chats";
import { canReportLocalTurn, isFinalAgentStatus, isOpenAgentStatus } from "../../../domain/agent-status";
import { TaskNotFoundError } from "../../../domain";
import type { AgentTaskStatus } from "../../../domain/sets";
import { localChats } from "../database/tables";
import { insertAgentTask } from "../requests/request-rows";
import { onCloseSituation, OPEN_REQUEST } from "../requests/agent-status-sql";
import { appendEntry } from "../requests/request-store/request-entries";
import { chatRequestTitleOf } from "../requests/request-store/request-titles";
import { turnMarks } from "../requests/request-store/request-turns";
import type { Db, Tx } from "../shared/tx";
import { ulid } from "ulid";

const linkRow = rowDecoder({ taskId: c.text, deletedAt: c.timestamp.nullable() });
const taskRow = rowDecoder({ status: c.text, name: c.text });
const staleRow = rowDecoder({ userId: c.text, taskId: c.text, updatedAt: c.timestamp });
const closedStatusRow = rowDecoder({ status: c.text });
const messageRow = rowDecoder({ id: c.text, content: c.text.nullable() });

/** O turno que se fecha: o relato inteiro, ou so o id e o status (o turno que a API fecha sozinha). */
type ClosingTurn = Pick<LocalChatTurnReport, "id" | "status"> & Partial<Omit<LocalChatTurnReport, "id" | "status">>;

const TURN_MARK_ROUTE = "local" as const;

/** O que o `trace` do turno mostra do resultado: concluido e `done`, qualquer outro fim e `failed`. */
const traceStatusOf = (status: LocalChatTurnStatus): "done" | "failed" => (status === "completed" ? "done" : "failed");

function usageFields(turn: ClosingTurn): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = [];
  if (turn.model) fields.push({ label: "Modelo", value: turn.model });
  if (turn.effort) fields.push({ label: "Esforço", value: turn.effort });
  if (turn.usage?.inputTokens !== undefined) fields.push({ label: "Tokens de entrada", value: String(turn.usage.inputTokens) });
  if (turn.usage?.outputTokens !== undefined) fields.push({ label: "Tokens de saída", value: String(turn.usage.outputTokens) });
  if (turn.usage?.costUsd !== undefined) fields.push({ label: "Custo (USD)", value: String(turn.usage.costUsd) });
  return fields;
}

/**
 * O chat local no SQLite: uma linha em `local_chats` por sessao do Claude Code e a tarefa `chat` dela, gravadas na mesma
 * transacao do escritor unico. Os turnos usam as mesmas entradas dos turnos das outras rotas (mensagem, pensamentos do
 * rastro, resposta e a marca do fim), entao a leitura de pedidos os devolve sem codigo proprio. Nenhum job e criado.
 */
export class SqliteLocalChats implements LocalChats {
  constructor(private readonly db: Db) {}

  async report(input: Parameters<LocalChats["report"]>[0]): Promise<LocalChatReportResult> {
    const { userId, sessionId, report } = input;
    return this.db.transaction(async (tx) => {
      const found = await tx.get(sql`
        SELECT l.task_id AS "taskId", t.deleted_at AS "deletedAt" FROM local_chats l JOIN tasks t ON t.id = l.task_id
        WHERE l.user_id = ${userId} AND l.session_id = ${sessionId}`, linkRow);
      if (found?.deletedAt) throw new TaskNotFoundError();
      const created = !found;
      const taskId = found?.taskId ?? await this.create(tx, userId, sessionId, report);

      const turns: LocalChatReportResult["turns"] = [];
      for (const turn of report.turns) turns.push({ id: turn.id, status: await this.apply(tx, taskId, turn) });
      if (report.title) await this.retitle(tx, taskId, report.title);

      // Todo relato e sinal de vida, ate o que nao muda nada (o batimento do turno aberto).
      await tx.execute(sql`UPDATE local_chats SET updated_at = ${NOW} WHERE user_id = ${userId} AND session_id = ${sessionId}`);
      return { taskId, created, turns };
    });
  }

  private async create(tx: Tx, userId: string, sessionId: string, report: LocalChatReport): Promise<string> {
    if (!report.projectId) throw new InvalidInputError("projectId is required on the first report of a local chat");
    const first = report.turns[0] as LocalChatTurnReport;
    const taskId = ulid();
    await insertAgentTask(tx, {
      id: taskId, userId, kind: "chat", status: "running",
      name: report.title || chatRequestTitleOf(first.message),
      data: { mode: TURN_MARK_ROUTE, route: TURN_MARK_ROUTE, sessionId },
      project: { projectId: report.projectId },
    });
    await tx.execute(localChats.insert({ userId, sessionId, taskId }));
    return taskId;
  }

  /** O turno do relato: novo, aberto ou fechado. Devolve o status que a API guarda dele depois do relato. */
  private async apply(tx: Tx, taskId: string, turn: LocalChatTurnReport): Promise<LocalChatTurnStatus> {
    const marks = await turnMarks(tx, taskId);
    const mark = marks.find((candidate) => candidate.id === turn.id);
    const task = await tx.get(sql`SELECT status, name FROM tasks WHERE id = ${taskId}`, taskRow) as { status: string; name: string };

    if (mark?.closed) return this.closedStatusOf(tx, taskId, turn.id);
    if (mark) {
      await this.rewriteMessage(tx, taskId, turn, task.name);
      const current = task.status as AgentTaskStatus;
      if (turn.status === current || !canReportLocalTurn(current, turn.status)) return current as LocalChatTurnStatus;
      if (isFinalAgentStatus(turn.status)) await this.close(tx, taskId, turn);
      else await tx.execute(sql`UPDATE tasks SET status = ${turn.status}, updated_at = ${NOW} WHERE id = ${taskId}`);
      return turn.status;
    }

    // Um turno novo: o que ainda estava aberto nao termina mais (o desktop so abre um turno por vez), fecha interrompido.
    const open = marks.find((candidate) => !candidate.closed);
    if (open) await this.close(tx, taskId, { id: open.id, status: "interrupted" });
    await appendEntry(tx, taskId, { kind: "message", role: "user", content: turn.message, data: { route: TURN_MARK_ROUTE } }, turn.id);
    const opening: AgentTaskStatus = isOpenAgentStatus(turn.status) ? turn.status : "running";
    await tx.execute(sql`
      UPDATE tasks SET status = ${opening}, situation = NULL, finished_at = NULL, updated_at = ${NOW} WHERE id = ${taskId}`);
    if (isFinalAgentStatus(turn.status)) await this.close(tx, taskId, turn);
    return turn.status;
  }

  /**
   * O turno aberto aceita a mensagem nova: o Claude Code junta num so turno as mensagens que esperavam na fila, e o
   * desktop relata o texto inteiro. O titulo por codigo, se ainda e o da conversa, acompanha a primeira mensagem.
   */
  private async rewriteMessage(tx: Tx, taskId: string, turn: LocalChatTurnReport, name: string): Promise<void> {
    const changed = await tx.get(sql`
      SELECT id, content FROM task_entries
      WHERE task_id = ${taskId} AND kind = 'message' AND role = 'user' AND data->>'turnId' = ${turn.id}`, messageRow);
    if (!changed || changed.content === turn.message) return;
    const first = await this.firstMessage(tx, taskId);
    const codeTitled = first?.id === changed.id && !!first.content && name === chatRequestTitleOf(first.content);
    await tx.execute(sql`UPDATE task_entries SET content = ${turn.message} WHERE id = ${changed.id}`);
    await tx.execute(sql`
      UPDATE tasks SET name = ${codeTitled ? chatRequestTitleOf(turn.message) : name}, updated_at = ${NOW} WHERE id = ${taskId}`);
  }

  private firstMessage(tx: Tx, taskId: string) {
    return tx.get(sql`
      SELECT id, content FROM task_entries WHERE task_id = ${taskId} AND kind = 'message' AND role = 'user' AND data->>'turnId' IS NOT NULL
      ORDER BY id LIMIT 1`, messageRow);
  }

  private async closedStatusOf(tx: Tx, taskId: string, turnId: string): Promise<LocalChatTurnStatus> {
    const closed = await tx.get(sql`
      SELECT data->>'status' AS status FROM task_entries
      WHERE task_id = ${taskId} AND kind = 'result' AND data->>'type' = 'turn' AND data->>'turnId' = ${turnId}`, closedStatusRow);
    return (closed?.status ?? "interrupted") as LocalChatTurnStatus;
  }

  /**
   * Fecha o turno aberto: a tarefa recebe o status e a situacao do fim e o turno ganha o rastro, a resposta e a marca do
   * fim (essas entradas nunca mudam, entao so entram aqui; so a mensagem do turno aberto se reescreve). Nao enfileira
   * nada: nem o titulo pelo modelo.
   */
  private async close(
    tx: Tx, taskId: string, turn: ClosingTurn, finishedAt?: Date,
  ): Promise<void> {
    const status: AgentTaskStatus = turn.status;
    const closed = await tx.execute(sql`
      UPDATE tasks SET status = ${status}, situation = ${onCloseSituation(sql`${status}`)},
        finished_at = ${finishedAt ?? (turn.finishedAt ? new Date(turn.finishedAt) : NOW)}, updated_at = ${NOW}
      WHERE id = ${taskId} AND actor = 'agent' AND kind = 'chat' AND status IN ${OPEN_REQUEST}
      RETURNING id`);
    if (closed.rows.length === 0) return;

    const entries: AgentTraceEntryDto[] = (turn.trace ?? []).map((item, index) => ({
      id: `${turn.id}-${index + 1}`, kind: "tool", label: item.tool, source: item.tool,
      ...(item.summary ? { summary: item.summary } : {}), status: "done",
    }));
    for (const entry of entries) {
      await appendEntry(tx, taskId, { kind: "thought", content: entry.summary ?? entry.label, data: { trace: entry } }, turn.id);
    }
    const startedAt = turn.startedAt ? new Date(turn.startedAt) : undefined;
    const endedAt = turn.finishedAt ? new Date(turn.finishedAt) : new Date();
    await appendEntry(tx, taskId, {
      kind: "trace",
      data: {
        stage: "turn", route: TURN_MARK_ROUTE, status: traceStatusOf(turn.status),
        ...(startedAt ? { startedAt: startedAt.toISOString(), durationMs: Math.max(0, endedAt.getTime() - startedAt.getTime()) } : {}),
        fields: usageFields(turn),
      },
    }, turn.id);
    if (turn.answer) await appendEntry(tx, taskId, { kind: "message", role: "agent", content: turn.answer }, turn.id);
    await appendEntry(tx, taskId, {
      kind: "result",
      data: {
        type: "turn", status, model: null, route: TURN_MARK_ROUTE,
        ...(status === "cancelled" ? { errorCode: "cancelled" } : {}),
      },
    }, turn.id);
  }

  /** O titulo curto do desktop so vale enquanto o nome ainda e o por codigo: o que a pessoa deu vale mais. */
  private async retitle(tx: Tx, taskId: string, title: string): Promise<void> {
    const first = await this.firstMessage(tx, taskId);
    const task = await tx.get(sql`SELECT status, name FROM tasks WHERE id = ${taskId}`, taskRow);
    if (!first?.content || !task || task.name !== chatRequestTitleOf(first.content)) return;
    await tx.execute(sql`UPDATE tasks SET name = ${title.trim()}, updated_at = ${NOW} WHERE id = ${taskId} AND ${title.trim()} <> ''`);
  }

  async interruptStale(silentSince: Date): Promise<number> {
    const candidates = await this.db.all(sql`
      SELECT l.user_id AS "userId", l.task_id AS "taskId", l.updated_at AS "updatedAt"
      FROM local_chats l JOIN tasks t ON t.id = l.task_id
      WHERE t.deleted_at IS NULL AND t.status IN ${OPEN_REQUEST} AND l.updated_at <= ${silentSince}`, staleRow);
    let interrupted = 0;
    for (const chat of candidates) {
      if (await this.db.transaction((tx) => this.interrupt(tx, chat, silentSince))) interrupted++;
    }
    return interrupted;
  }

  /** Confere de novo dentro da transacao (um relato pode ter chegado depois da lista) e fecha o turno aberto. */
  private async interrupt(tx: Tx, chat: { userId: string; taskId: string }, silentSince: Date): Promise<boolean> {
    const fresh = await tx.get(sql`
      SELECT l.updated_at AS "updatedAt", l.user_id AS "userId", l.task_id AS "taskId" FROM local_chats l JOIN tasks t ON t.id = l.task_id
      WHERE l.task_id = ${chat.taskId} AND t.status IN ${OPEN_REQUEST} AND l.updated_at <= ${silentSince}`, staleRow);
    if (!fresh) return false;
    const open = (await turnMarks(tx, chat.taskId)).find((mark) => !mark.closed);
    if (!open) return false;
    await this.close(tx, chat.taskId, { id: open.id, status: "interrupted" }, fresh.updatedAt);
    return true;
  }
}
