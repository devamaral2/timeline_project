import { MAX_ACTIVE_SCHEDULED_TASKS } from "@repo/contracts";
import { c, jsonMerge, NOW, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { parseFallbackCommand, PROFILE_STEP_AGENTS, REQUEST_JOBS } from "../../../api-core/requests/request-steps";
import {
  nextRunAtAfter, retryAfter, scheduleOf, type StartDueRunResult, type StartRunResult,
} from "../../../api-core/scheduled-tasks/scheduled-tasks";
import { FINAL_AGENT_STATUSES } from "../../../domain";
import { isFinalAgentStatus, startStatusOf } from "../../../domain/agent-status";
import { AGENT_STATUSES, SUBTASK_RELATION } from "../../../domain/sets";
import { enqueueJobInTransaction } from "../../jobs/job-context";
import { tasks, taskTaskRelation } from "../database/tables";
import { OPEN_REQUEST } from "../requests/agent-status-sql";
import { insertAgentTask, newOrderedId } from "../requests/request-rows";
import { appendEntry } from "../requests/request-store/request-entries";

/**
 * O comeco e o fim de uma execucao agendada (ADR 0036), cada um dentro da transacao de quem chama. E aqui, e so aqui,
 * que o status da tarefa agendada anda com as execucoes dela, fora da tabela de transicoes.
 */

const parentRow = rowDecoder({
  name: c.text, description: c.text, projectId: c.text, status: c.oneOf(AGENT_STATUSES), data: tasks.columns.data,
});
const idRow = rowDecoder({ id: c.text });
const countRow = rowDecoder({ total: c.integer });
const dataRow = rowDecoder({ data: tasks.columns.data });
const endedRow = rowDecoder({
  parentId: c.text, status: c.oneOf(AGENT_STATUSES), attempt: c.integer, acted: c.boolean, noRetry: c.boolean,
});

/** Quantas tarefas agendadas da pessoa estao ativas (em um status que nao e final). */
export async function activeCount(tx: Tx, userId: string): Promise<number> {
  const [active] = await tx.all(
    sql`SELECT count(*) AS "total" FROM tasks
      WHERE user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL
        AND status NOT IN ${sql.in(FINAL_AGENT_STATUSES)}`,
    countRow,
  );
  return active?.total ?? 0;
}

/**
 * Tarefa agendada viva com algo vencido em `now`, o horario marcado ou a nova tentativa (os instantes sao ISO 8601, que
 * se comparam como texto).
 */
export const isDue = (now: Date) => {
  const until = now.toISOString();
  return sql`kind = 'cron' AND deleted_at IS NULL AND (data->>'nextRunAt' <= ${until} OR data->>'$.retry.at' <= ${until})`;
};

/** Ha uma execucao aberta da tarefa agendada `parentId` (uma expressao SQL), que ainda cumpra `extra`. */
export const hasOpenRun = (parentId: ReturnType<typeof sql>, extra: ReturnType<typeof sql> = sql.empty) => sql`EXISTS (
  SELECT 1 FROM task_task_relation o JOIN tasks run ON run.id = o.to_task_id
  WHERE o.from_task_id = ${parentId} AND o.relation = ${SUBTASK_RELATION} AND run.kind = 'cron_run'
    AND run.deleted_at IS NULL AND run.status IN ${OPEN_REQUEST} ${extra})`;

/**
 * Nasce a execucao e comeca a rodar: a `cron_run` no projeto da agendada, subtarefa dela, com a instrucao como mensagem
 * do usuario, e o job do despacho, o mesmo caminho de um pedido digitado ao assistente (`fallback:` incluido). A
 * agendada passa a `running`, e a nova tentativa que esperava deixa de existir. O proximo horario marcado nao e tocado.
 * Nada e gravado quando ja ha uma execucao aberta.
 *
 * A que roda uma agendada ja encerrada com o teto de ativas cheio e marcada (`overLimit`): ela roda, mas nao ganha nova
 * tentativa, que devolveria a agendada a espera alem do teto. Com vaga, a vaga e dela enquanto roda.
 */
export async function startRunIn(tx: Tx, taskId: string, userId: string, attempt = 1): Promise<StartRunResult> {
  const parent = await tx.get(sql`
    SELECT name, description, project_id AS "projectId", status, data FROM tasks
    WHERE id = ${taskId} AND user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL`, parentRow);
  if (!parent) return { outcome: "not_found" };
  const open = await tx.get(sql`SELECT ${taskId} AS id WHERE ${hasOpenRun(sql`${taskId}`)}`, idRow);
  if (open) return { outcome: "open" };

  const runId = newOrderedId();
  // O perfil da tarefa agendada vale para a execucao (ela o leva consigo, mesmo que a tarefa mude depois), e a sessao do pi
  // mora na tarefa agendada: a execucao diz de quem.
  const agent = scheduleOf({ kind: "cron", data: parent.data as Record<string, unknown> })?.agent;
  const forced = parseFallbackCommand(parent.description);
  const overLimit = isFinalAgentStatus(parent.status) && (await activeCount(tx, userId)) >= MAX_ACTIVE_SCHEDULED_TASKS;
  await insertAgentTask(tx, {
    id: runId,
    userId,
    kind: "cron_run",
    status: startStatusOf("steps"),
    name: parent.name,
    data: {
      route: "steps", attempt, scheduledTaskId: taskId, ...(agent ? { agent } : {}),
      ...(forced ? { forceFallback: true } : {}), ...(overLimit ? { overLimit } : {}),
    },
    project: { projectId: parent.projectId },
  });
  await appendEntry(tx, runId, { kind: "message", role: "user", content: forced ?? parent.description });
  await tx.execute(taskTaskRelation.insert({ fromTaskId: taskId, toTaskId: runId, relation: SUBTASK_RELATION }));
  await tx.execute(sql`
    UPDATE tasks SET status = 'running', finished_at = NULL, updated_at = ${NOW},
      data = ${jsonMerge(sql.raw("data"), { retry: null })}
    WHERE id = ${taskId}`);
  await enqueueJobInTransaction(tx, {
    kind: REQUEST_JOBS.dispatch, userId, actorId: userId, taskId: runId, payload: { requestId: runId }, dedupeKey: runId,
  });
  return { outcome: "started", runId };
}

/**
 * O disparo do que venceu em `now`. No horario marcado, `startRunIn` e o instante avanca para o primeiro depois de `now`
 * na mesma transacao: o horario passa na frente da nova tentativa, que e abandonada. Sem horario vencido, roda a nova
 * tentativa. Com uma execucao aberta nada e gravado, e o que venceu continua vencido.
 */
export async function startDueRunIn(tx: Tx, taskId: string, userId: string, now: Date): Promise<StartDueRunResult> {
  const due = await tx.get(sql`
    SELECT data FROM tasks WHERE id = ${taskId} AND user_id = ${userId} AND ${isDue(now)}`, dataRow);
  const scheduled = due && scheduleOf({ kind: "cron", data: due.data as Record<string, unknown> });
  if (!scheduled) return { outcome: "not_due" };
  const onTime = scheduled.nextRunAt !== undefined && scheduled.nextRunAt <= now.toISOString();
  const result = await startRunIn(tx, taskId, userId, onTime ? 1 : scheduled.retry?.attempt);
  if (result.outcome !== "started" || !onTime) return result;
  // `null` apaga o instante: nao ha mais vez nenhuma.
  const next = jsonMerge(sql.raw("data"), { nextRunAt: nextRunAtAfter(scheduled.schedule, now) ?? null });
  await tx.execute(sql`UPDATE tasks SET data = ${next} WHERE id = ${taskId}`);
  return result;
}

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
 * A execucao `runId` rodou num agente de perfil (pi, ADR 0038): a sessao dele mora na tarefa agendada e mostra o que ele
 * ja fez, entao uma nova tentativa continua dali em vez de repetir. E o que troca a regra "nao repete depois de agir".
 */
const onSession = (runId: string) => sql`EXISTS (
  SELECT 1 FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
  WHERE r.from_task_id = ${runId} AND r.relation = 'step' AND s.data->>'agent' IN ${sql.in(PROFILE_STEP_AGENTS)})`;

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
      ((coalesce(ended.data->>'mayHaveActed', 0) OR ${recordedWrite(runId)}) AND NOT ${onSession(runId)}) AS "acted",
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
