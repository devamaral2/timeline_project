import type { Schedule } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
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

export interface ScheduledTasks {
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
