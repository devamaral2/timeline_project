import { c, NOW, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { parseFallbackCommand, REQUEST_JOBS } from "../../../api-core/requests/request-steps";
import type { StartRunResult } from "../../../api-core/scheduled-tasks/scheduled-tasks";
import { startStatusOf } from "../../../domain/agent-status";
import { SUBTASK_RELATION } from "../../../domain/sets";
import { enqueueJobInTransaction } from "../../jobs/job-context";
import { taskTaskRelation } from "../database/tables";
import { OPEN_REQUEST } from "../requests/agent-status-sql";
import { insertAgentTask, newOrderedId } from "../requests/request-rows";
import { appendEntry } from "../requests/request-store/request-entries";

/**
 * O comeco e o fim de uma execucao agendada (ADR 0035), cada um dentro da transacao de quem chama. E aqui, e so aqui,
 * que o status da tarefa agendada anda com as execucoes dela, fora da tabela de transicoes.
 */

const parentRow = rowDecoder({ name: c.text, description: c.text, projectId: c.text });
const idRow = rowDecoder({ id: c.text });

/** Ha uma execucao aberta da tarefa agendada `parentId` (uma expressao SQL). */
const hasOpenRun = (parentId: ReturnType<typeof sql>) => sql`EXISTS (
  SELECT 1 FROM task_task_relation o JOIN tasks run ON run.id = o.to_task_id
  WHERE o.from_task_id = ${parentId} AND o.relation = ${SUBTASK_RELATION} AND run.kind = 'cron_run'
    AND run.deleted_at IS NULL AND run.status IN ${OPEN_REQUEST})`;

/**
 * Nasce a execucao e comeca a rodar: a `cron_run` no projeto da agendada, subtarefa dela, com a instrucao como mensagem
 * do usuario, e o job do despacho, o mesmo caminho de um pedido digitado ao assistente (`fallback:` incluido). A
 * agendada passa a `running`. O proximo horario marcado nao e tocado. Nada e gravado quando ja ha uma execucao aberta.
 */
export async function startRunIn(tx: Tx, taskId: string, userId: string): Promise<StartRunResult> {
  const parent = await tx.get(sql`
    SELECT name, description, project_id AS "projectId" FROM tasks
    WHERE id = ${taskId} AND user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL`, parentRow);
  if (!parent) return { outcome: "not_found" };
  const open = await tx.get(sql`SELECT ${taskId} AS id WHERE ${hasOpenRun(sql`${taskId}`)}`, idRow);
  if (open) return { outcome: "open" };

  const runId = newOrderedId();
  const forced = parseFallbackCommand(parent.description);
  await insertAgentTask(tx, {
    id: runId,
    userId,
    kind: "cron_run",
    status: startStatusOf("steps"),
    name: parent.name,
    data: { route: "steps", ...(forced ? { forceFallback: true } : {}) },
    project: { projectId: parent.projectId },
  });
  await appendEntry(tx, runId, { kind: "message", role: "user", content: forced ?? parent.description });
  await tx.execute(taskTaskRelation.insert({ fromTaskId: taskId, toTaskId: runId, relation: SUBTASK_RELATION }));
  await tx.execute(sql`UPDATE tasks SET status = 'running', finished_at = NULL, updated_at = ${NOW} WHERE id = ${taskId}`);
  await enqueueJobInTransaction(tx, {
    kind: REQUEST_JOBS.dispatch, userId, actorId: userId, taskId: runId, payload: { requestId: runId }, dedupeKey: runId,
  });
  return { outcome: "started", runId };
}

/**
 * Uma execucao terminou (por qualquer caminho, cancelamento incluido): a tarefa agendada volta a aguardar a proxima vez.
 * Nao faz nada quando `runId` nao e uma execucao agendada.
 */
export async function settleScheduledTask(tx: Tx, runId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE tasks AS parent SET status = 'queued', updated_at = ${NOW}
    WHERE parent.kind = 'cron' AND parent.status = 'running' AND parent.deleted_at IS NULL
      AND parent.id IN (
        SELECT r.from_task_id FROM task_task_relation r JOIN tasks ended ON ended.id = r.to_task_id
        WHERE r.to_task_id = ${runId} AND r.relation = ${SUBTASK_RELATION} AND ended.kind = 'cron_run')
      AND NOT ${hasOpenRun(sql.raw("parent.id"))}`);
}
