import type { Schedule } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
import { isScheduledTaskKind } from "@repo/domain";
import type { AgentTaskStatus, Task } from "@repo/domain";

/**
 * A tarefa agendada LEGADA (`cron` em `app.db`, ADR 0036): o agendamento, o proximo instante e a nova tentativa em `tasks.data`.
 * Desde o S26 ninguem cria mais essas linhas (a tarefa agendada e um agente com agendamento no `agents.db`:
 * `scheduled-task-store.ts`); `scheduleOf` e `attemptOf` so servem a `task.dto.ts` para ler o que existe, e saem com a
 * migration do S33 que apaga as linhas.
 */

/** O que `data` guarda da tarefa agendada. */
export interface ScheduledTaskData {
  schedule: Schedule;
  /** Instante ISO 8601; ausente quando nao ha mais vez nenhuma. */
  nextRunAt?: string;
  /** A nova tentativa que espera a vez dela. */
  retry?: ScheduledRetry;
}

/** A nova tentativa que a tarefa agendada espera, em `data.retry`. */
export interface ScheduledRetry {
  /** Instante ISO 8601 a partir do qual ela roda. */
  at: string;
  attempt: number;
}

export interface ScheduledRun {
  id: string;
  status: AgentTaskStatus;
  /** Qual tentativa ela e, a partir de 1. */
  attempt: number;
  startedAt?: Date;
  finishedAt?: Date;
}

/** Qual tentativa uma execucao e, do que `data` guarda dela; a anterior as tentativas e a primeira. */
export function attemptOf(data: Record<string, unknown>): number {
  return typeof data.attempt === "number" ? data.attempt : 1;
}

/** `open`: ja ha uma execucao aberta. `not_found`: nao e uma tarefa agendada viva deste usuario. */
export type StartRunResult = { outcome: "started"; runId: string } | { outcome: "open" } | { outcome: "not_found" };

const isRetry = (value: unknown): value is ScheduledRetry =>
  typeof (value as ScheduledRetry | null | undefined)?.at === "string" && typeof (value as ScheduledRetry).attempt === "number";

/** O agendamento gravado na tarefa agendada; `undefined` nas demais e quando o que esta gravado nao e um agendamento. */
export function scheduleOf(task: Pick<Task, "kind" | "data">): ScheduledTaskData | undefined {
  if (!isScheduledTaskKind(task.kind)) return undefined;
  const schedule = scheduleSchema.safeParse(task.data.schedule);
  if (!schedule.success) return undefined;
  const { nextRunAt, retry } = task.data;
  return {
    schedule: schedule.data,
    ...(typeof nextRunAt === "string" ? { nextRunAt } : {}),
    ...(isRetry(retry) ? { retry } : {}),
  };
}
