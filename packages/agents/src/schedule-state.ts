import { rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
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

/**
 * A de uma unica vez que acabou: modo `once` (a unica coisa do agendamento que este pacote le), sem proximo instante nem nova
 * tentativa, ja com uma execucao, nenhuma aberta e a ultima nao e uma falha que o varredor ainda nao assentou (ela pode
 * ganhar nova tentativa). E a mesma regra do SQL de `activeCount`.
 */
export function isScheduleFinished(schedule: AgentSchedule, open: AgentRun | null, last: AgentRun | null): boolean {
  const mode = (schedule.schedule as { mode?: unknown } | null)?.mode;
  if (mode !== "once" || schedule.nextRunAt !== null || schedule.retryAt !== null || schedule.lastRunId === null || open) return false;
  return !(last?.status === "failed" && schedule.meta.settledRunId !== last.id);
}

/** A condicao "esta tarefa tem uma execucao aberta", do lado de uma linha `s` de `agent_schedules`. */
export const hasOpenExecution = sql`EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = s.agent_id AND r.kind = ${SCHEDULED_RUN_KIND}
  AND r.status IN ('queued', 'running'))`;

/** `isScheduleFinished` em SQL, do lado de uma linha `s` de `agent_schedules`. */
export const FINISHED = sql`(json_extract(s.schedule, '$.mode') = 'once' AND s.next_run_at IS NULL AND s.retry_at IS NULL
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
 * por quem assenta a falha sem nova tentativa. So mexe na thread que ainda esta onde o agendamento a pos (`reserved` ou
 * `routines`): a que a pessoa ja decidiu outra coisa fica. `runId` e a execucao que acabou; sem agente (nao e agendada), nada.
 */
export async function promoteFinishedOnceOfRunIn(tx: SqlExecutor, runId: string, at: Date): Promise<void> {
  await tx.execute(
    sql`UPDATE agent_threads SET situation = 'awaiting_review', updated_at = ${at}
      WHERE situation IN ('reserved', 'routines')
        AND routine_agent_id = (SELECT agent_id FROM agent_runs WHERE id = ${runId} AND kind = ${SCHEDULED_RUN_KIND})
        AND EXISTS (SELECT 1 FROM agent_schedules s WHERE s.agent_id = agent_threads.routine_agent_id AND ${FINISHED})`,
  );
}

/** O mesmo, pelo id do agente (o varredor que assenta a falha sem nova tentativa o tem, nao a execucao). */
export async function promoteFinishedOnceIn(tx: SqlExecutor, agentId: string, at: Date): Promise<void> {
  await tx.execute(
    sql`UPDATE agent_threads SET situation = 'awaiting_review', updated_at = ${at}
      WHERE situation IN ('reserved', 'routines') AND routine_agent_id = ${agentId}
        AND EXISTS (SELECT 1 FROM agent_schedules s WHERE s.agent_id = ${agentId} AND ${FINISHED})`,
  );
}
