import type { Schedule, ScheduledRunStatus, ScheduledTaskStatus } from "@repo/contracts";

/**
 * A tarefa agendada (ADR 0036, S26): um agente do `agents.db` (nome e instrucao) com a linha de agendamento, e cada vez
 * que ela roda e uma execucao `scheduled-run` dele. O id da tarefa e o id do agente. Esta e a porta que os casos de uso
 * enxergam; `infrastructure/agents/agents-store-scheduled-tasks.ts` a implementa sobre o `AgentsStore`.
 */

/** Uma execucao da tarefa agendada no historico dela. */
export interface ScheduledRun {
  id: string;
  /** O vocabulario do historico: `succeeded` e `completed`. */
  status: ScheduledRunStatus;
  /** Qual tentativa ela e, a partir de 1. */
  attempt: number;
  startedAt?: Date;
  finishedAt?: Date;
}

/** A tarefa agendada como as telas a leem, antes de virar `ScheduledTaskDto`. */
export interface ScheduledTaskRecord {
  id: string;
  userId: string;
  name: string;
  /** A instrucao para a IA (`agents.config.instruction`). */
  instruction: string;
  /** O projeto logico; `null` e o pessoal do usuario. */
  projectId: string | null;
  schedule: Schedule;
  nextRunAt: Date | null;
  /** O status derivado do agendamento e da execucao (ver `scheduledTaskStatus`). */
  status: ScheduledTaskStatus;
  /** Quando a de uma unica vez acabou; ausente nas demais. */
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewScheduledTask {
  userId: string;
  name: string;
  instruction: string;
  projectId?: string;
  schedule: Schedule;
  nextRunAt: Date | null;
  /** A execucao do agente que cria (proveniencia), guardada nos metadados da rotina. */
  createdByRunId?: string;
}

export type CreateScheduledResult = { outcome: "created"; taskId: string } | { outcome: "limit" };

export interface ScheduledTaskEdit {
  /** Nome, instrucao e projeto vem juntos (a tarefa por inteiro) ou nenhum (so o agendamento). */
  fields?: { name: string; instruction: string; projectId: string | null };
  /** O agendamento novo e o proximo instante dele; ausente quando o gravado nao muda. */
  reschedule?: { schedule: Schedule; nextRunAt: Date | null };
}

export type EditScheduledResult = "updated" | "not_found" | "limit";

/** `open`: ja ha uma execucao aberta. `not_found`: nao e uma tarefa agendada viva deste usuario. */
export type StartRunResult = { outcome: "started"; runId: string } | { outcome: "open" } | { outcome: "not_found" };

export interface ScheduledTaskStore {
  /** Cria se a pessoa tem menos de `maxActive` ativas (ver `AgentsStore.schedules.createLimited`). */
  create(task: NewScheduledTask, maxActive: number): Promise<CreateScheduledResult>;
  get(userId: string, taskId: string): Promise<ScheduledTaskRecord | undefined>;
  /** Da mais nova para a mais antiga. */
  list(userId: string): Promise<ScheduledTaskRecord[]>;
  /** As `limit` execucoes mais recentes, da mais nova para a mais antiga. */
  runsOf(userId: string, taskId: string, limit: number): Promise<ScheduledRun[]>;
  edit(userId: string, taskId: string, edit: ScheduledTaskEdit, maxActive: number): Promise<EditScheduledResult>;
  /**
   * Cancela a tarefa (ADR 0045): cancela a execucao aberta e tira o agendamento; a thread (em Finalizadas) e as execucoes ficam.
   * `false`: nao e uma tarefa agendada viva deste usuario.
   */
  remove(userId: string, taskId: string): Promise<boolean>;
  /**
   * "Executar agora": uma execucao, sem tocar no proximo horario; passado o teto, sem nova tentativa. `admin`: a pessoa e
   * administradora, como o auth disse neste pedido (#492); a administradora nao gasta vaga gratis.
   */
  startRun(userId: string, taskId: string, maxActive: number, admin?: boolean): Promise<StartRunResult>;
}
