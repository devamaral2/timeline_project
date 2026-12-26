import type { ActivateScheduleResult, ScheduleAuthor, ScheduleOrigin } from "@repo/agents/store";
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
  /** De onde veio a instrucao (ADR 0082). */
  origin: ScheduleOrigin;
  /** O status derivado do agendamento e da execucao (ver `scheduledTaskStatus`). */
  status: ScheduledTaskStatus;
  /** Quando a de uma unica vez acabou; ausente nas demais. */
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewScheduledTask {
  userId: string;
  /** Quem pede, pela credencial do cracha; a de `agent` nasce aguardando a ativacao (ADR 0081). */
  author: ScheduleAuthor;
  /** A classe de quem escreve a instrucao (ADR 0082). */
  origin: ScheduleOrigin;
  name: string;
  instruction: string;
  projectId?: string;
  schedule: Schedule;
  nextRunAt: Date | null;
  /** A execucao do agente que cria (proveniencia), guardada nos metadados da rotina. */
  createdByRunId?: string;
}

export type CreateScheduledResult = { outcome: "created"; taskId: string } | { outcome: "limit" } | { outcome: "pending_limit" };

export interface ScheduledTaskEdit {
  /** Quem edita: a edicao de um agente devolve a tarefa a espera da ativacao. */
  author: ScheduleAuthor;
  /** A classe de quem edita: so vale para o texto que a edicao trouxer (ADR 0082). */
  origin: ScheduleOrigin;
  /** Nome, instrucao e projeto vem juntos (a tarefa por inteiro) ou nenhum (so o agendamento). */
  fields?: { name: string; instruction: string; projectId: string | null };
  /** O agendamento novo e o proximo instante dele; ausente quando o gravado nao muda. */
  reschedule?: { schedule: Schedule; nextRunAt: Date | null };
}

export type EditScheduledResult = "updated" | "not_found" | "limit";

/** `open`: ja ha uma execucao aberta. `not_found`: nao e uma tarefa agendada viva deste usuario. */
export type StartRunResult = { outcome: "started"; runId: string } | { outcome: "open" } | { outcome: "not_found" };

export interface ScheduledTaskLimits {
  maxActive: number;
  /** Quantas podem aguardar a ativacao. */
  maxPending: number;
}

export interface ScheduledTaskStore {
  /** Cria dentro dos tetos da pessoa (ver `AgentsStore.schedules.createLimited`). */
  create(task: NewScheduledTask, limits: ScheduledTaskLimits): Promise<CreateScheduledResult>;
  /**
   * A ativacao da que aguarda (ver `AgentsStore.schedules.activate`). `nextRun` calcula o proximo instante do agendamento
   * gravado, ou lanca com o motivo de nao haver mais vez nenhuma.
   */
  activate(userId: string, taskId: string, maxActive: number, nextRun: (schedule: Schedule) => Date | null): Promise<ActivateScheduleResult>;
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
