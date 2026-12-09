import { SCHEDULED_RUN_MAX_ATTEMPTS, type AgentProfileName, type Schedule, type UpdateScheduledTaskInput } from "@repo/contracts";
import { agentProfileSchema, scheduleSchema } from "@repo/contracts/schemas";
import { nextRuns, sameSchedule, scheduleProblem } from "@repo/timeline";
import { isScheduledTaskKind, isSuccessAgentStatus } from "../../domain/agent-status";
import { InvalidInputError } from "../agent/errors/agent.errors";
import type { AgentTaskStatus, Task } from "../../domain";
import type { TurnRef } from "../requests/request-store";

/**
 * A tarefa agendada (`cron`, ADR 0036): o agendamento, o proximo instante devido e a nova tentativa pendente moram em
 * `tasks.data`, junto com a tarefa, e cada vez que ela roda e uma `cron_run` subtarefa dela.
 */

/** O que `data` guarda da tarefa agendada. */
export interface ScheduledTaskData {
  schedule: Schedule;
  /** O perfil de agente que executa a tarefa direto, sem o roteador (ADR 0038); ausente, a execucao passa pelo JEV. */
  agent?: AgentProfileName;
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

/**
 * O que a edicao muda em `data` quando o agendamento gravado deixa de valer: o proximo instante e contado de novo
 * (`null` o apaga) e a nova tentativa que esperava e abandonada. `undefined` quando o agendamento e o mesmo, e entao o
 * que venceu continua vencido. Recusa o agendamento novo que nao pode ser salvo.
 */
export function reschedule(current: Schedule | undefined, next: Schedule, now: Date) {
  if (current && sameSchedule(current, next)) return undefined;
  const problem = scheduleProblem(next, now);
  if (problem) throw new InvalidInputError(problem);
  return { schedule: next, nextRunAt: nextRunAtAfter(next, now) ?? null, retry: null };
}

/**
 * A edicao: os campos da criacao (sem projeto, a tarefa vai para `diario`) ou so o agendamento, que mantem os gravados;
 * e o instante em que vale o agendamento novo.
 */
export type ScheduledTaskEdit = UpdateScheduledTaskInput & { now: Date };

/** A chave do turno que pediu a tarefa pelo chat (`data.createdFrom`): numa conversa, a mensagem; fora dela, o pedido. */
export const originOf = ({ id, turnId }: TurnRef): string => (turnId ? `${id}:${turnId}` : id);

/**
 * `limit`: a de uma unica vez ja encerrada voltaria a aguardar (tambem a que roda um "Executar agora" alem do teto),
 * mas a pessoa ja esta no teto. `not_found`: nao e uma tarefa agendada viva deste usuario.
 */
export type UpdateScheduledTaskResult = "updated" | "not_found" | "limit";

export interface ScheduledTasks {
  /**
   * Edita a tarefa agendada numa transacao so, com o que `reschedule` disser do agendamento. A que estava encerrada e
   * ganhou um agendamento novo volta a aguardar, se a pessoa tem menos de `maxActive` ativas.
   */
  update(taskId: string, userId: string, edit: ScheduledTaskEdit, maxActive: number): Promise<UpdateScheduledTaskResult>;
  /**
   * Exclui a tarefa agendada e as execucoes dela, cancelando a aberta, numa transacao so: depois dela nada mais nasce
   * nem roda, e os jobs vivos dela ficam gravados como cancelados. Devolve os ids desses jobs, para abortar os que este
   * processo esta rodando, ou `undefined` quando nao e uma tarefa agendada viva deste usuario.
   */
  remove(taskId: string, userId: string): Promise<string[] | undefined>;
  /** As tarefas agendadas, de qualquer usuario, cujo proximo instante ou nova tentativa ja chegou. */
  dueTasks(now: Date): Promise<{ id: string; userId: string }[]>;
  /**
   * O disparo do que venceu: como `startRun`. No horario marcado, na mesma transacao o proximo instante passa para o
   * primeiro depois de `now`, e a nova tentativa que esperava e abandonada. Assim um horario nunca gera duas execucoes e
   * os horarios perdidos viram uma so. Sem horario vencido, roda a nova tentativa, e o proximo instante nao muda. Com
   * uma execucao aberta nada muda: o que venceu continua vencido e roda quando ela terminar.
   */
  startDueRun(taskId: string, userId: string, now: Date): Promise<StartDueRunResult>;
  /**
   * A unica operacao que cria uma execucao agendada e a poe para rodar, usada por quem quer que a dispare. Numa
   * transacao so: a `cron_run` subtarefa, a instrucao, o job que a executa e a tarefa agendada em `running`. Ha no maximo
   * uma execucao aberta por tarefa agendada, o proximo horario marcado nao muda, e a nova tentativa que esperava deixa de
   * existir: a execucao nova toma o lugar dela.
   */
  startRun(taskId: string, userId: string): Promise<StartRunResult>;
  /**
   * Grava a tarefa agendada nova, se a pessoa tem menos de `maxActive` ativas (em um status que nao e final). Conta e
   * grava na mesma transacao: dois pedidos ao mesmo tempo nao passam do teto. Devolve o id dela, ou `undefined` quando o
   * teto ja foi atingido. A pedida pelo `turn` do chat e idempotente: se ele ja criou a sua, vale o id dela e nada e
   * gravado, nem o teto conta. Se o turno nao esta mais aberto (cancelado), nada e gravado e sobe
   * `AgentRunCancelledError`.
   */
  create(task: Task, maxActive: number, turn?: TurnRef): Promise<string | undefined>;
  /** A tarefa agendada que o turno `origin` criou, mesmo que ja excluida; `undefined` quando ele nao criou nenhuma. */
  createdFrom(userId: string, origin: string): Promise<CreatedFromChat | undefined>;
  /** As execucoes mais recentes da tarefa agendada, da mais nova para a mais antiga. */
  runsOf(taskId: string, limit: number): Promise<ScheduledRun[]>;
}

const isRetry = (value: unknown): value is ScheduledRetry =>
  typeof (value as ScheduledRetry | null | undefined)?.at === "string" && typeof (value as ScheduledRetry).attempt === "number";

/** O agendamento gravado na tarefa agendada; `undefined` nas demais e quando o que esta gravado nao e um agendamento. */
export function scheduleOf(task: Pick<Task, "kind" | "data">): ScheduledTaskData | undefined {
  if (!isScheduledTaskKind(task.kind)) return undefined;
  const schedule = scheduleSchema.safeParse(task.data.schedule);
  if (!schedule.success) return undefined;
  const { nextRunAt, retry } = task.data;
  const agent = agentProfileSchema.safeParse(task.data.agent);
  return {
    schedule: schedule.data,
    ...(agent.success ? { agent: agent.data } : {}),
    ...(typeof nextRunAt === "string" ? { nextRunAt } : {}),
    ...(isRetry(retry) ? { retry } : {}),
  };
}
