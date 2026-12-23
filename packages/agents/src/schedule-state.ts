import { jsonMerge, rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import type { AgentRun, AgentSchedule } from "./records";
import { agentsTable, runsTable, schedulesTable } from "./tables";

/**
 * O estado de um agendamento que a thread da tarefa agendada precisa (ADR 0045): se ele ainda vale, e a hora em que a de uma
 * vez que acabou vira thread comum. Mora fora do `schedules-repository` porque o `jobs-repository` (que fecha as execucoes) o
 * chama, e o `schedules-repository` ja depende do dele.
 */

const runDecoder = rowDecoder(runsTable.columns);
const scheduleDecoder = rowDecoder(schedulesTable.columns);
const agentDecoder = rowDecoder(agentsTable.columns);

/** O tipo da execucao de uma tarefa agendada (e do job): uma por vez que o agendamento roda. */
export const SCHEDULED_RUN_KIND = "scheduled-run";

/** A marca do agendamento de que a thread dele ja virou comum (`promoteFinishedOnceIn`); a edicao do agendamento a apaga. */
export const THREAD_PROMOTED = "threadPromoted";

/**
 * A de uma unica vez que acabou: modo `once` (a unica coisa do agendamento que este pacote le), sem proximo instante nem nova
 * tentativa, ja com uma execucao, nenhuma aberta e a ultima nao e uma falha que o varredor ainda nao assentou (ela pode
 * ganhar nova tentativa). A que espera a ativacao (`enabled = 0`) nunca acabou: o "Executar agora" nela deixa uma execucao
 * sem proximo instante, e ela segue esperando a pessoa. E a mesma regra do SQL de `activeCount`.
 */
export function isScheduleFinished(schedule: AgentSchedule, open: AgentRun | null, last: AgentRun | null): boolean {
  const mode = (schedule.schedule as { mode?: unknown } | null)?.mode;
  if (!schedule.enabled || mode !== "once" || schedule.nextRunAt !== null || schedule.retryAt !== null || schedule.lastRunId === null || open) return false;
  return !(last?.status === "failed" && schedule.meta.settledRunId !== last.id);
}

/** A condicao "esta tarefa tem uma execucao aberta", do lado de uma linha `s` de `agent_schedules`. */
export const hasOpenExecution = sql`EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = s.agent_id AND r.kind = ${SCHEDULED_RUN_KIND}
  AND r.status IN ('queued', 'running'))`;

/** `isScheduleFinished` em SQL, do lado de uma linha `s` de `agent_schedules`. */
export const FINISHED = sql`(s.enabled = 1 AND json_extract(s.schedule, '$.mode') = 'once' AND s.next_run_at IS NULL AND s.retry_at IS NULL
  AND s.last_run_id IS NOT NULL AND NOT ${hasOpenExecution}
  AND NOT EXISTS (SELECT 1 FROM agent_runs l WHERE l.id = s.last_run_id AND l.status = 'failed'
    AND coalesce(json_extract(s.meta, '$.settledRunId'), '') <> l.id))`;

/** A execucao aberta da tarefa (`queued` ou `running`), se ha. */
export async function openExecutionIn(executor: SqlExecutor, agentId: string): Promise<AgentRun | undefined> {
  return executor.get(
    sql`SELECT ${runsTable.select()} FROM agent_runs
      WHERE agent_id = ${agentId} AND kind = ${SCHEDULED_RUN_KIND} AND status IN ('queued', 'running')
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    runDecoder,
  );
}

/** O agendamento, o agente e a execucao aberta e a ultima da tarefa `agentId` do usuario; `undefined`: nao existe. */
export async function scheduleStateIn(
  executor: SqlExecutor,
  userId: string,
  agentId: string,
): Promise<{ agentName: string; agentConfig: unknown; schedule: AgentSchedule; open: AgentRun | null; last: AgentRun | null; finished: boolean } | undefined> {
  const schedule = await executor.get(
    sql`SELECT ${schedulesTable.select()} FROM agent_schedules WHERE agent_id = ${agentId} AND user_id = ${userId}`,
    scheduleDecoder,
  );
  if (!schedule) return undefined;
  const agent = await executor.get(sql`SELECT ${agentsTable.select()} FROM agents WHERE id = ${agentId}`, agentDecoder);
  if (!agent) return undefined;
  const open = (await openExecutionIn(executor, agentId)) ?? null;
  const last = schedule.lastRunId
    ? ((await executor.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${schedule.lastRunId}`, runDecoder)) ?? null)
    : null;
  return { agentName: agent.name, agentConfig: agent.config, schedule, open, last, finished: isScheduleFinished(schedule, open, last) };
}

/**
 * A de uma vez que acabou deixa de ser tarefa agendada em pe e vira thread comum em Aguardando revisao (ADR 0045). Chamado,
 * na transacao de quem a faz, por tudo o que pode acabar uma execucao agendada (o job que fecha, o que expira, o cancelamento) e
 * por quem assenta a falha sem nova tentativa. Acontece **uma vez so por agendamento**: a transicao grava `meta.threadPromoted`
 * no agendamento, e um "Executar agora" que fecha depois nao a repete, entao a thread que a pessoa reservou ou finalizou
 * depois disso fica onde ela a pos. Editar o agendamento (a de uma vez volta a esperar em Reservadas) apaga a marca. So mexe na
 * thread que ainda esta onde o agendamento a pos (`reserved` ou `routines`). `runId` e a execucao que acabou; sem agente (nao e
 * agendada), nada.
 */
export async function promoteFinishedOnceOfRunIn(tx: SqlExecutor, runId: string, at: Date): Promise<void> {
  const run = await tx.get(
    sql`SELECT agent_id AS "agentId" FROM agent_runs WHERE id = ${runId} AND kind = ${SCHEDULED_RUN_KIND}`,
    rowDecoder({ agentId: runsTable.columns.agentId }),
  );
  if (run?.agentId) await promoteFinishedOnceIn(tx, run.agentId, at);
}

/** O mesmo, pelo id do agente (o varredor que assenta a falha sem nova tentativa o tem, nao a execucao). */
export async function promoteFinishedOnceIn(tx: SqlExecutor, agentId: string, at: Date): Promise<void> {
  const due = await tx.get(
    sql`SELECT s.agent_id AS "agentId" FROM agent_schedules s
      WHERE s.agent_id = ${agentId} AND ${FINISHED} AND coalesce(json_extract(s.meta, ${`$.${THREAD_PROMOTED}`}), 0) = 0`,
    rowDecoder({ agentId: schedulesTable.columns.agentId }),
  );
  if (!due) return;
  await tx.execute(
    sql`UPDATE agent_schedules SET meta = ${jsonMerge(sql.raw("meta"), { [THREAD_PROMOTED]: true })} WHERE agent_id = ${agentId}`,
  );
  await tx.execute(
    sql`UPDATE agent_threads SET situation = 'awaiting_review', updated_at = ${at}
      WHERE situation IN ('reserved', 'routines') AND routine_agent_id = ${agentId}`,
  );
}
