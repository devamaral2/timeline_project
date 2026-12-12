import { c, jsonMerge, NOW, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { retryAfter } from "../../../api-core/scheduled-tasks/scheduled-tasks";
import { AGENT_STATUSES, SUBTASK_RELATION } from "@repo/domain";
import { OPEN_REQUEST } from "@repo/domain/persistence";

/**
 * LEGADO (S26): o fim de uma execucao agendada `cron_run` em `app.db`, dentro da transacao de quem chama. Ninguem mais cria
 * essas linhas (a tarefa agendada vive no `agents.db`); fica porque `request-close.ts` ainda a chama, e o S28 a apaga.
 */

const endedRow = rowDecoder({
  parentId: c.text, status: c.oneOf(AGENT_STATUSES), attempt: c.integer, acted: c.boolean, noRetry: c.boolean,
});

/** Ha uma execucao aberta da tarefa agendada `parentId` (uma expressao SQL), que ainda cumpra `extra`. */
export const hasOpenRun = (parentId: ReturnType<typeof sql>, extra: ReturnType<typeof sql> = sql.empty) => sql`EXISTS (
  SELECT 1 FROM task_task_relation o JOIN tasks run ON run.id = o.to_task_id
  WHERE o.from_task_id = ${parentId} AND o.relation = ${SUBTASK_RELATION} AND run.kind = 'cron_run'
    AND run.deleted_at IS NULL AND run.status IN ${OPEN_REQUEST} ${extra})`;

/** A de uma unica vez cujo horario ja disparou: nao ha mais horario marcado a esperar. */
const ONCE_IS_OVER = sql.raw("(parent.data->>'$.schedule.mode' = 'once' AND parent.data->>'nextRunAt' IS NULL)");

/**
 * A execucao `runId` registrou criacao, alteracao ou exclusao, nela ou num passo dela: o mesmo que o detalhe dela mostra.
 * O artefato que so foi usado nao conta.
 */
const recordedWrite = (runId: string) => sql`EXISTS (
  WITH sources(id) AS (
    SELECT ${runId}
    UNION ALL
    SELECT to_task_id FROM task_task_relation WHERE from_task_id = ${runId} AND relation = 'step')
  SELECT 1 FROM sources s
  WHERE EXISTS (SELECT 1 FROM task_task_relation w
      WHERE w.from_task_id = s.id AND w.relation IN ('generates', 'updates', 'deletes'))
    OR EXISTS (SELECT 1 FROM task_artifact_relation w
      WHERE w.task_id = s.id AND w.relation IN ('creates', 'updates', 'deletes')))`;

/**
 * Uma execucao terminou (por qualquer caminho, cancelamento incluido): a tarefa agendada volta a aguardar a proxima vez.
 * Com `endedAt`, ela terminou sozinha e pode ganhar uma nova tentativa contada dali; sem ele, a pessoa a cancelou e nao
 * ha nova tentativa. Tambem nao ganha a que passou do teto (`overLimit`), a que comecou antes de o agendamento mudar
 * (`rescheduled`: a nova tentativa rodaria a instrucao de agora fora do horario novo) nem a recusada por nao ser do dono
 * das ferramentas (`forbidden`: repetir daria no mesmo). A de uma unica vez que ja passou do horario, e que nao vai ser
 * tentada de novo, acaba junto com a execucao, concluida se ela deu certo e falha nos demais casos. Nao faz nada quando
 * `runId` nao e uma execucao agendada.
 */
export async function settleScheduledTask(tx: Tx, runId: string, endedAt?: Date): Promise<void> {
  const ended = await tx.get(sql`
    SELECT parent.id AS "parentId", ended.status AS "status", coalesce(ended.data->>'attempt', 1) AS "attempt",
      (coalesce(ended.data->>'mayHaveActed', 0) OR ${recordedWrite(runId)}) AS "acted",
      (coalesce(ended.data->>'overLimit', 0) OR coalesce(ended.data->>'rescheduled', 0)
        OR ended.data->>'errorCode' IS 'forbidden') AS "noRetry"
    FROM task_task_relation r JOIN tasks parent ON parent.id = r.from_task_id JOIN tasks ended ON ended.id = r.to_task_id
    WHERE r.to_task_id = ${runId} AND r.relation = ${SUBTASK_RELATION}
      AND ended.kind = 'cron_run' AND parent.kind = 'cron' AND parent.status = 'running' AND parent.deleted_at IS NULL
      AND NOT ${hasOpenRun(sql.raw("parent.id"))}`, endedRow);
  if (!ended) return;
  const retry = endedAt && !ended.noRetry ? retryAfter(ended, endedAt) : undefined;
  const over = retry ? sql.raw("0") : ONCE_IS_OVER;
  await tx.execute(sql`
    UPDATE tasks AS parent SET
      status = CASE WHEN NOT ${over} THEN 'queued' WHEN ${ended.status} = 'completed' THEN 'completed' ELSE 'failed' END,
      finished_at = CASE WHEN ${over} THEN ${NOW} END,
      data = ${jsonMerge(sql.raw("data"), { retry: retry ?? null })},
      updated_at = ${NOW}
    WHERE parent.id = ${ended.parentId}`);
}
