import type { RequestErrorCode } from "@repo/contracts";
import { REQUEST_JOBS } from "../../../../api-core/requests/request-steps";
import type { RequestOutcome } from "../../../../api-core/requests/request-store";
import { isChatKind } from "../../../../domain/agent-status";
import { enqueueJobInTransaction } from "../../../jobs/job-context";
import { taskEntries, tasks, taskTaskRelation } from "../../database/tables";
import { type Db, jsonMerge, NOW, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { settleScheduledTask } from "../../scheduled-tasks/scheduled-run";
import { before, onCloseSituation, OPEN_REQUEST, STOPPED_STATUS, STOPPED_STATUS_OF_STEP, IN_PROGRESS } from "../agent-status-sql";
import { appendEntry } from "./request-entries";
import { closedRow, idRow, inTransaction, kindRow } from "./request-sql";
import { startNextTurnIn } from "./request-start";
import { chatRequestTitleOf } from "./request-titles";
import { turnMarks } from "./request-turns";

const nameRow = rowDecoder({ name: tasks.columns.name });
const contentRow = rowDecoder({ content: taskEntries.columns.content });

/**
 * Encerra o pedido se ele ainda esta aberto. Numa conversa encerra o turno (o de `outcome.turnId`, ou o em andamento) e
 * so ele: a tarefa recebe o status do fim dele, e se ha outro turno esperando, ele comeca na mesma transacao. A
 * resposta final e a ultima entrada do turno; depois dela vem a marca do fim. `endedAt` e o relogio do agendamento: dele
 * conta a nova tentativa de uma execucao agendada que falhou.
 */
export async function closeRequest(
  tx: Tx, requestId: string, status: "completed" | "failed" | "interrupted", outcome: RequestOutcome, endedAt = new Date(),
): Promise<boolean> {
  const task = await tx.get(sql`
    SELECT kind, user_id AS "userId", status FROM tasks WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step'`, kindRow);
  if (!task) return false;
  let turn: string | undefined;
  if (isChatKind(task.kind)) {
    turn = (await turnMarks(tx, requestId)).find((mark) => !mark.closed)?.id;
    if (!turn || (outcome.turnId && outcome.turnId !== turn)) return false;
  }
  const patch = {
    ...(outcome.failedSteps?.length ? { failedSteps: outcome.failedSteps } : {}),
    ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
  };
  const closed = await tx.execute(sql`
    UPDATE tasks SET status = ${status}, situation = ${onCloseSituation(sql`${status}`)}, finished_at = ${NOW}, updated_at = ${NOW},
      data = ${jsonMerge(sql.raw("data"), patch)}
    WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before(status)}
    RETURNING id, data, status`, closedRow);
  const [now] = closed.rows;
  if (!now) return false;
  await settleScheduledTask(tx, requestId, endedAt);

  if (outcome.trace) {
    // O rastro do Hermes carrega texto (o que ele pensou, o que mandou as ferramentas): cada item e um
    // pensamento. O trace guarda so os numeros e codigos do pedido inteiro.
    const { entries, ...header } = outcome.trace;
    for (const entry of entries) {
      await appendEntry(tx, requestId, { kind: "thought", content: entry.summary ?? entry.label, data: { trace: entry } }, turn);
    }
    await appendEntry(tx, requestId, { kind: "trace", data: { stage: "turn", ...header } }, turn);
  }
  if (outcome.thought) await appendEntry(tx, requestId, { kind: "thought", content: outcome.thought }, turn);
  if (outcome.message) await appendEntry(tx, requestId, { kind: "message", role: "agent", content: outcome.message }, turn);
  if (turn) {
    await endTurn(tx, requestId, turn, now);
    await enqueueTitle(tx, requestId, turn, task.userId, status);
    await startNextTurnIn(tx, requestId);
  }
  return true;
}

export async function completeVoice(database: Db, tx: unknown, input: { requestId: string; taskId: string }): Promise<void> {
  await inTransaction(database, tx, async (run) => {
    await run.execute(taskTaskRelation.insert({ fromTaskId: input.requestId, toTaskId: input.taskId, relation: "generates" }));
    await appendEntry(run, input.requestId, { kind: "result", data: { type: "voice", taskId: input.taskId } });
    // O pedido foi cancelado enquanto o modelo trabalhava: o erro desfaz a tarefa.
    if (!(await closeRequest(run, input.requestId, "completed", {}))) throw new Error("Request is no longer open");
  });
}

/**
 * O titulo da conversa: quando um turno termina com sucesso (qualquer rota, porque todo turno fecha por aqui) e o nome
 * da conversa ainda e o titulo por codigo da primeira mensagem, um job curto pede ao modelo um nome melhor. O turno
 * que falhou ou foi interrompido nao enfileira, e o primeiro que da certo pode ser o segundo ou o terceiro. Depois que
 * o modelo troca o nome, ou que a pessoa da outro, o nome deixa de ser o de codigo e nada mais entra na fila. A chave
 * do job e a conversa: ele entra uma vez so, e se o modelo falhar fica o titulo por codigo. O job nao leva `taskId`:
 * cancelar a conversa nao o cancela, e o progresso de um turno em andamento nao o enxerga.
 */
async function enqueueTitle(tx: Tx, requestId: string, turn: string, userId: string, status: string): Promise<void> {
  if (status !== "completed") return;
  const first = await tx.get(sql`
    SELECT content FROM task_entries
    WHERE task_id = ${requestId} AND kind = 'message' AND role = 'user' AND data->>'turnId' IS NOT NULL
    ORDER BY id LIMIT 1`, contentRow);
  const task = await tx.get(sql`SELECT name FROM tasks WHERE id = ${requestId}`, nameRow);
  if (!first?.content || !task || task.name !== chatRequestTitleOf(first.content)) return;
  await enqueueJobInTransaction(tx, {
    kind: REQUEST_JOBS.chatTitle, userId, actorId: userId,
    payload: { requestId, turnId: turn, provisional: task.name }, dedupeKey: requestId,
  });
}

/**
 * A marca do fim do turno: o status, a rota, o que o despacho escolheu e o modelo que valia no turno, para ele continuar
 * legivel depois que a tarefa seguir para o proximo (`tasks.data` guarda so o do turno em andamento). O modelo vai
 * sempre, `null` sem escolha: o modelo que a conversa ganhar depois nao passa a valer para este turno.
 */
async function endTurn(tx: Tx, requestId: string, turn: string, task: { status: string | null; data: unknown }): Promise<void> {
  const { route, dispatch, errorCode, failedSteps, model } = (task.data ?? {}) as Record<string, unknown>;
  await appendEntry(tx, requestId, {
    kind: "result",
    data: {
      type: "turn", status: task.status, model: model ?? null,
      ...(route ? { route } : {}), ...(dispatch ? { dispatch } : {}),
      ...(errorCode ? { errorCode } : {}), ...(failedSteps ? { failedSteps } : {}),
    },
  }, turn);
}

/** `open` e a transacao de quem cancela junto com outra gravacao; sem ela, o cancelamento abre a sua. */
export async function cancelRequest(database: Db, requestId: string, open?: Tx): Promise<string[]> {
  return inTransaction(database, open, async (tx) => {
    // Numa conversa so o turno em andamento: o resto espera por `startNextTurn`, depois dos jobs cancelados.
    const [turn] = (await turnMarks(tx, requestId)).filter((mark) => !mark.closed);
    const cancelled = await tx.execute(sql`
      UPDATE tasks SET status = ${STOPPED_STATUS}, situation = ${onCloseSituation(STOPPED_STATUS)}, finished_at = ${NOW}, updated_at = ${NOW},
        data = ${jsonMerge(sql.raw("data"), { errorCode: "cancelled" satisfies RequestErrorCode })}
      WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${OPEN_REQUEST}
      RETURNING id, data, status`, closedRow);
    const [now] = cancelled.rows;
    if (!now) return [];
    await settleScheduledTask(tx, requestId);
    const ofTurn = turn ? sql`AND s.data->>'turnId' = ${turn.id}` : sql``;
    await tx.execute(sql`
      UPDATE tasks AS s SET status = ${STOPPED_STATUS_OF_STEP}, finished_at = ${NOW}, updated_at = ${NOW}
      FROM task_task_relation r
      WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND r.to_task_id = s.id
        AND s.kind = 'step' AND s.status IN ${IN_PROGRESS} ${ofTurn}`);
    const steps = await tx.all(sql`
      SELECT r.to_task_id AS id FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
      WHERE r.from_task_id = ${requestId} AND r.relation = 'step' ${ofTurn}`, idRow);
    if (turn) await endTurn(tx, requestId, turn.id, now);
    return [requestId, ...steps.map((row) => row.id)];
  });
}
