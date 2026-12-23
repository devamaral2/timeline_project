import type { ProjectDto, ScheduledTaskStatus, ScheduledTaskDto } from "@repo/contracts";
import type { ScheduledRun, ScheduledTaskRecord } from "./scheduled-task-store";

/**
 * O status que a tarefa agendada mostra (ADR 0036, ponto 5), derivado do agendamento e da execucao: `awaiting_activation`
 * enquanto a pessoa nao a ativa (ADR 0081, mesmo com um "Executar agora" andando), `running` com uma execucao aberta, `preparing` enquanto nunca rodou, `queued` aguardando a proxima vez e, na de uma unica vez que acabou,
 * `completed` ou `failed` pela ultima execucao (o cancelamento conta como falha). O adaptador do `agents.db` o calcula.
 */
export type ScheduledStatusInput = { awaitingActivation: boolean; open: boolean; finished: boolean; ran: boolean; lastSucceeded: boolean };

export function scheduledTaskStatus({ awaitingActivation, open, finished, ran, lastSucceeded }: ScheduledStatusInput): ScheduledTaskStatus {
  if (awaitingActivation) return "awaiting_activation";
  if (open) return "running";
  if (finished) return lastSucceeded ? "completed" : "failed";
  return ran ? "queued" : "preparing";
}

/** A tarefa agendada como `ScheduledTaskDto` (a lista passa `runs` vazio ou o historico, o detalhe passa as 50 ultimas). */
export function toScheduledTaskDto(task: ScheduledTaskRecord, project: ProjectDto, runs: readonly ScheduledRun[]): ScheduledTaskDto {
  return {
    id: task.id,
    actor: "agent",
    kind: "cron",
    status: task.status,
    priority: "medium",
    name: task.name,
    description: task.instruction,
    project,
    ...(task.finishedAt ? { finishedAt: task.finishedAt.toISOString() } : {}),
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    origin: task.origin,
    revision: 1,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    schedule: task.schedule,
    ...(task.nextRunAt ? { nextRunAt: task.nextRunAt.toISOString() } : {}),
    runs: runs.map((run) => ({
      id: run.id,
      status: run.status,
      attempt: run.attempt,
      ...(run.startedAt ? { startedAt: run.startedAt.toISOString() } : {}),
      ...(run.finishedAt ? { finishedAt: run.finishedAt.toISOString() } : {}),
    })),
  };
}
