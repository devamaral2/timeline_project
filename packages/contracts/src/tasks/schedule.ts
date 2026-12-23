/**
 * O agendamento da tarefa agendada (`cron`, ADR 0036). Quem calcula os horarios, o texto da regra e o que falta
 * preencher e `@repo/timeline`, para o servidor e os clientes chegarem aos mesmos instantes.
 */

import type { DataOrigin } from "../data-origin";
import type { ProjectDto } from "./task.dto";
import type { ArtifactType } from "../artifacts/artifact.dto";

export type ScheduleMode = "once" | "repeat" | "cron";

export type ScheduleFrequency = "hourly" | "daily" | "weekly" | "monthly";

export interface Schedule {
  mode: ScheduleMode;
  /** `YYYY-MM-DD`: o dia da execucao unica, ou desde quando a repeticao conta. */
  date: string;
  /** `HH:MM`. Na repeticao por hora, e com a data o ponto de onde as horas contam, atravessando os dias. */
  time: string;
  frequency: ScheduleFrequency;
  interval: number;
  /** Bit 0 = domingo, como o `byWeekday` da recorrencia. */
  weekdays: number;
  monthDay: number;
  /** Expressao cron de cinco campos: minuto, hora, dia, mes e dia da semana. */
  expression: string;
  /** Nome IANA do fuso em que a data, a hora e a expressao valem. */
  timeZone: string;
}

/** Quantas tarefas agendadas uma pessoa pode ter ativas (fora dos status finais). */
export const MAX_ACTIVE_SCHEDULED_TASKS = 20;

/**
 * O `code` do 409 de quem ja tem o maximo de tarefas agendadas ativas. Distingue essa recusa dos outros conflitos, como
 * o de uma `Idempotency-Key` ainda em andamento.
 */
export const SCHEDULED_LIMIT_CODE = "scheduled_limit";

/**
 * Quantas tarefas agendadas podem esperar a ativacao da pessoa ao mesmo tempo: a que um agente cria nasce assim e nao conta
 * nas ativas (ADR 0081), entao tem teto proprio para um agente nao encher a lista.
 */
export const MAX_PENDING_SCHEDULED_TASKS = 20;

/** O `code` do 409 da criacao por um agente com o teto de tarefas aguardando ativacao cheio. */
export const SCHEDULED_PENDING_LIMIT_CODE = "scheduled_pending_limit";

/** `POST /api/requests/scheduled` cria a tarefa agendada; `PUT /api/requests/scheduled/:taskId` a edita por inteiro. */
export interface CreateScheduledTaskInput {
  name: string;
  /** A instrucao para a IA; na tarefa gravada, e a descricao. */
  description: string;
  /** Sem ele, a tarefa fica em `diario`. */
  projectId?: string;
  schedule: Schedule;
}

/**
 * O corpo do `PUT /api/requests/scheduled/:taskId`: a tarefa por inteiro, ou so o agendamento, que mantem o nome, a
 * instrucao e o projeto gravados.
 */
export type UpdateScheduledTaskInput = CreateScheduledTaskInput | { schedule: Schedule };

/**
 * Quantas vezes, no maximo, uma execucao e tentada quando falha: a primeira e mais tres. Os clientes escrevem
 * "Tentativa n de 4" com este numero.
 */
export const SCHEDULED_RUN_MAX_ATTEMPTS = 4;

/**
 * O status que a tarefa agendada mostra (ADR 0036, ponto 5): `awaiting_activation` enquanto a pessoa nao ativa a que um
 * agente criou ou editou (ADR 0081; ganha dos demais, e `runs` diz se ha um "Executar agora" andando), `running` com uma
 * execucao aberta, `preparing` enquanto nunca rodou, `queued` aguardando a proxima vez e, na de uma unica vez que acabou,
 * `completed` ou `failed`.
 */
export type ScheduledTaskStatus = "awaiting_activation" | "preparing" | "queued" | "running" | "completed" | "failed";

/** O status de uma execucao da tarefa agendada: o de um pedido (`RequestStatus`), das cinco fases da execucao de agente. */
export type ScheduledRunStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";

/** Uma execucao agendada (`cron_run`) no historico da tarefa agendada. */
export interface ScheduledRunDto {
  id: string;
  status: ScheduledRunStatus;
  /** Qual tentativa ela e, de 1 a `SCHEDULED_RUN_MAX_ATTEMPTS`. */
  attempt: number;
  startedAt?: string;
  finishedAt?: string;
}

/**
 * `GET /api/requests/scheduled/:taskId`: a tarefa agendada com o agendamento, o proximo instante e o historico. A
 * tarefa agendada nao e uma tarefa de `app.db` (ela mora no `agents.db`, ADR 0036): o fio guarda o desenho que os
 * clientes ja leem (`actor: "agent"`, `kind: "cron"`, constantes de compatibilidade do fio), por isso nao e um `TaskCardDto`.
 */
export interface ScheduledTaskDto {
  id: string;
  actor: "agent";
  kind: "cron";
  status: ScheduledTaskStatus;
  priority: "medium";
  name: string;
  /** A instrucao para a IA. */
  description: string;
  project: ProjectDto;
  /** Quando uma execucao unica terminou. */
  finishedAt?: string;
  longRunning: false;
  notifyOffsetsMinutes: [];
  tags: [];
  artifactTypes: ArtifactType[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  schedule: Schedule;
  /** O proximo instante devido (ISO 8601); ausente quando nao ha mais vez nenhuma. */
  nextRunAt?: string;
  /** De onde veio a instrucao (ADR 0082). */
  origin?: DataOrigin;
  /** As 50 execucoes mais recentes, da mais nova para a mais antiga. */
  runs: ScheduledRunDto[];
}
