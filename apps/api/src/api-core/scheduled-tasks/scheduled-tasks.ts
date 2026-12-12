import { SCHEDULED_RUN_MAX_ATTEMPTS, type Schedule } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
import { nextRuns } from "@repo/timeline";
import { isScheduledTaskKind, isSuccessAgentStatus } from "@repo/domain";
import type { AgentTaskStatus, Task } from "@repo/domain";
import type { TurnRef } from "../requests/request-store";

/**
 * A tarefa agendada LEGADA (`cron` em `app.db`, ADR 0036): o agendamento, o proximo instante e a nova tentativa em `tasks.data`,
 * e cada vez que ela rodava, uma `cron_run` subtarefa. Desde o S26 ninguem cria mais essas linhas (a tarefa agendada e um
 * agente com agendamento no `agents.db`: `scheduled-task-store.ts`); isto fica so para ler o que existe e para o pipeline
 * antigo (`scheduled-run.ts`), que o S28 apaga.
 */

/** O que `data` guarda da tarefa agendada. */
export interface ScheduledTaskData {
  schedule: Schedule;
  /** Instante ISO 8601; ausente quando nao ha mais vez nenhuma. */
  nextRunAt?: string;
  /** A nova tentativa que espera a vez dela. */
  retry?: ScheduledRetry;
  /** So na criada pelo chat: o turno que a pediu, para a nova tentativa do job nao a criar de novo. */
  createdFrom?: string;
}

/** O que a resposta do chat diz da tarefa agendada que o turno criou. */
export type CreatedFromChat = Pick<ScheduledTaskData, "schedule" | "nextRunAt"> & { name: string };

export interface ScheduledRun {
  id: string;
  status: AgentTaskStatus;
  /** Qual tentativa ela e, a partir de 1. */
  attempt: number;
  startedAt?: Date;
  finishedAt?: Date;
}

/** Quanto uma execucao que falhou espera antes de ser tentada de novo. */
const RETRY_DELAY_MS = 5 * 60_000;

/** A nova tentativa que a tarefa agendada espera, em `data.retry`. */
export interface ScheduledRetry {
  /** Instante ISO 8601 a partir do qual ela roda. */
  at: string;
  attempt: number;
}

/** O que decide se uma execucao que terminou e tentada de novo. */
export interface EndedRun {
  status: AgentTaskStatus;
  attempt: number;
  /**
   * Pode ter agido: registrou criacao, alteracao ou exclusao, ou fez o que nao fica ligado a ela (o turno chegou ao
   * Hermes, ou o modo modelo rodou uma ferramenta que grava).
   */
  acted: boolean;
}

/**
 * A nova tentativa de uma execucao que terminou sozinha em `now` (quem a pessoa cancelou nem chega aqui). So quando ela
 * falhou ou foi interrompida, ha tentativa sobrando e repetir e seguro: nada do que ela pediu pode ter sido feito.
 */
export function retryAfter(run: EndedRun, now: Date): ScheduledRetry | undefined {
  if (isSuccessAgentStatus(run.status) || run.attempt >= SCHEDULED_RUN_MAX_ATTEMPTS || run.acted) return undefined;
  return { at: new Date(now.getTime() + RETRY_DELAY_MS).toISOString(), attempt: run.attempt + 1 };
}

/** Qual tentativa uma execucao e, do que `data` guarda dela; a anterior as tentativas e a primeira. */
export function attemptOf(data: Record<string, unknown>): number {
  return typeof data.attempt === "number" ? data.attempt : 1;
}

/** `open`: ja ha uma execucao aberta. `not_found`: nao e uma tarefa agendada viva deste usuario. */
export type StartRunResult = { outcome: "started"; runId: string } | { outcome: "open" } | { outcome: "not_found" };

/** `not_due`: a tarefa nao tem horario vencido (ou deixou de ter entre a busca e o disparo). */
export type StartDueRunResult = StartRunResult | { outcome: "not_due" };

/** O instante devido depois de `now`, como `data` o guarda; `undefined` quando nao ha mais vez nenhuma. */
export function nextRunAtAfter(schedule: Schedule, now: Date): string | undefined {
  return nextRuns(schedule, now, 1)[0]?.toISOString();
}

/** A chave do turno que pediu a tarefa pelo chat (`data.createdFrom`): numa conversa, a mensagem; fora dela, o pedido. */
export const originOf = ({ id, turnId }: TurnRef): string => (turnId ? `${id}:${turnId}` : id);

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
