import type { Schedule } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
import { nextRuns } from "@repo/timeline";
import type { AgentTaskStatus, Task } from "../../domain";

/**
 * A tarefa agendada (`cron`, ADR 0035): o agendamento e o proximo instante devido moram em `tasks.data`, junto com a
 * tarefa, e cada vez que ela roda e uma `cron_run` subtarefa dela.
 */

/** O que `data` guarda da tarefa agendada. */
export interface ScheduledTaskData {
  schedule: Schedule;
  /** Instante ISO 8601; ausente quando nao ha mais vez nenhuma. */
  nextRunAt?: string;
}

export interface ScheduledRun {
  id: string;
  status: AgentTaskStatus;
  startedAt?: Date;
  finishedAt?: Date;
}

/** `open`: ja ha uma execucao aberta. `not_found`: nao e uma tarefa agendada viva deste usuario. */
export type StartRunResult = { outcome: "started"; runId: string } | { outcome: "open" } | { outcome: "not_found" };

/** `not_due`: a tarefa nao tem horario vencido (ou deixou de ter entre a busca e o disparo). */
export type StartDueRunResult = StartRunResult | { outcome: "not_due" };

/** O instante devido depois de `now`, como `data` o guarda; `undefined` quando nao ha mais vez nenhuma. */
export function nextRunAtAfter(schedule: Schedule, now: Date): string | undefined {
  return nextRuns(schedule, now, 1)[0]?.toISOString();
}

export interface ScheduledTasks {
  /** As tarefas agendadas, de qualquer usuario, cujo proximo instante ja chegou. */
  dueTasks(now: Date): Promise<{ id: string; userId: string }[]>;
  /**
   * O disparo no horario: como `startRun`, e na mesma transacao o proximo instante passa para o primeiro depois de
   * `now`. Assim um horario nunca gera duas execucoes e os horarios perdidos viram uma so. Com uma execucao aberta nada
   * muda: o horario continua vencido e roda quando ela terminar.
   */
  startDueRun(taskId: string, userId: string, now: Date): Promise<StartDueRunResult>;
  /**
   * A unica operacao que cria uma execucao agendada e a poe para rodar, usada por quem quer que a dispare. Numa
   * transacao so: a `cron_run` subtarefa, a instrucao, o job que a executa e a tarefa agendada em `running`. Ha no maximo
   * uma execucao aberta por tarefa agendada, e o proximo horario marcado nao muda.
   */
  startRun(taskId: string, userId: string): Promise<StartRunResult>;
  /**
   * Grava a tarefa agendada nova, se a pessoa tem menos de `maxActive` ativas (em um status que nao e final). Conta e
   * grava na mesma transacao: dois pedidos ao mesmo tempo nao passam do teto. `false` quando o teto ja foi atingido.
   */
  create(task: Task, maxActive: number): Promise<boolean>;
  /** As execucoes mais recentes da tarefa agendada, da mais nova para a mais antiga. */
  runsOf(taskId: string, limit: number): Promise<ScheduledRun[]>;
}

/** O agendamento gravado na tarefa agendada; `undefined` nas demais e quando o que esta gravado nao e um agendamento. */
export function scheduleOf(task: Pick<Task, "kind" | "data">): ScheduledTaskData | undefined {
  if (task.kind !== "cron") return undefined;
  const schedule = scheduleSchema.safeParse(task.data.schedule);
  if (!schedule.success) return undefined;
  const nextRunAt = task.data.nextRunAt;
  return { schedule: schedule.data, ...(typeof nextRunAt === "string" ? { nextRunAt } : {}) };
}
