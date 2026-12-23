import type { ReserveUsage } from "@repo/agents/catalog";
import { type ActivateScheduleResult, type AgentRun, type AgentsStore, type ScheduledState, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import type { Schedule, ScheduledRunStatus } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
import { refusedByLimit } from "../../api-core/requests/free-limit";
import { scheduledTaskStatus } from "../../api-core/scheduled-tasks/scheduled-task.dto";
import type {
  CreateScheduledResult,
  EditScheduledResult,
  NewScheduledTask,
  ScheduledRun,
  ScheduledTaskEdit,
  ScheduledTaskLimits,
  ScheduledTaskRecord,
  ScheduledTaskStore,
  StartRunResult,
} from "../../api-core/scheduled-tasks/scheduled-task-store";

/** O vocabulario do historico da tarefa agendada: a execucao do `agents.db` tem cinco estados, e `succeeded` e `completed`. */
function runStatusOf(run: AgentRun): ScheduledRunStatus {
  switch (run.status) {
    case "succeeded":
      return "completed";
    case "failed":
      return run.phase === "interrupted" ? "interrupted" : "failed";
    case "awaiting_user":
      // So o chat pergunta (ADR 0046): uma rodada de tarefa agendada nunca chega aqui. Por seguranca, segue como em andamento.
      return "running";
    default:
      return run.status;
  }
}

function attemptOf(run: AgentRun): number {
  const attempt = run.meta.attempt;
  return typeof attempt === "number" && Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;
}

function toRun(run: AgentRun): ScheduledRun {
  return {
    id: run.id,
    status: runStatusOf(run),
    attempt: attemptOf(run),
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
  };
}

/** A instrucao mora em `agents.config.instruction`; sem ela (agente que nao e de tarefa agendada), vazia. */
function instructionOf(config: unknown): string {
  const instruction = (config as { instruction?: unknown } | null)?.instruction;
  return typeof instruction === "string" ? instruction : "";
}

/** `undefined` quando o agendamento gravado nao e um agendamento que o app entende: a tarefa nao e mostrada. */
function toRecord(state: ScheduledState): ScheduledTaskRecord | undefined {
  const schedule = scheduleSchema.safeParse(state.schedule.schedule);
  if (!schedule.success) return undefined;
  const { agent, schedule: row, open, last, finished } = state;
  return {
    id: agent.id,
    userId: agent.userId,
    name: agent.name,
    instruction: instructionOf(agent.config),
    projectId: row.projectId,
    schedule: schedule.data,
    nextRunAt: row.nextRunAt,
    origin: row.origin,
    status: scheduledTaskStatus({
      awaitingActivation: !row.enabled,
      open: open !== null,
      finished,
      ran: row.lastRunId !== null,
      lastSucceeded: last?.status === "succeeded",
    }),
    ...(finished && last?.finishedAt ? { finishedAt: last.finishedAt } : {}),
    createdAt: agent.createdAt,
    updatedAt: new Date(Math.max(agent.updatedAt.getTime(), row.updatedAt.getTime())),
  };
}

/** A tarefa agendada sobre o `agents.db` (S26): o agente, o agendamento e as execucoes `scheduled-run`. */
export class AgentsStoreScheduledTasks implements ScheduledTaskStore {
  constructor(
    private readonly store: AgentsStore,
    private readonly reserve: ReserveUsage,
  ) {}

  async create(task: NewScheduledTask, limits: ScheduledTaskLimits): Promise<CreateScheduledResult> {
    const result = await this.store.schedules.createLimited({
      userId: task.userId,
      author: task.author,
      origin: task.origin,
      agent: { name: task.name, config: { instruction: task.instruction } },
      projectId: task.projectId,
      schedule: task.schedule,
      nextRunAt: task.nextRunAt,
      ...limits,
      ...(task.createdByRunId ? { meta: { createdByRunId: task.createdByRunId } } : {}),
    });
    return "schedule" in result ? { outcome: "created", taskId: result.schedule.agentId } : result;
  }

  activate(userId: string, taskId: string, maxActive: number, nextRun: (schedule: Schedule) => Date | null): Promise<ActivateScheduleResult> {
    return this.store.schedules.activate(taskId, userId, {
      maxActive,
      // O agendamento que o app nao entende nao tem proximo instante: a tarefa segue aguardando.
      nextRun: (stored) => {
        const schedule = scheduleSchema.safeParse(stored);
        return schedule.success ? nextRun(schedule.data) : null;
      },
    });
  }

  async get(userId: string, taskId: string): Promise<ScheduledTaskRecord | undefined> {
    const [state] = await this.store.schedules.states(userId, taskId);
    return state && toRecord(state);
  }

  async list(userId: string): Promise<ScheduledTaskRecord[]> {
    const records: ScheduledTaskRecord[] = [];
    for (const state of (await this.store.schedules.states(userId)).reverse()) {
      const record = toRecord(state);
      if (record) records.push(record);
    }
    return records;
  }

  async runsOf(userId: string, taskId: string, limit: number): Promise<ScheduledRun[]> {
    const runs = await this.store.runs.list(userId, { agentId: taskId, kind: SCHEDULED_RUN_KIND, order: "desc", limit });
    return runs.map(toRun);
  }

  edit(userId: string, taskId: string, edit: ScheduledTaskEdit, maxActive: number): Promise<EditScheduledResult> {
    return this.store.schedules.edit(
      taskId,
      userId,
      {
        ...(edit.fields ? { name: edit.fields.name, instruction: edit.fields.instruction, projectId: edit.fields.projectId } : {}),
        ...(edit.reschedule ? { reschedule: edit.reschedule } : {}),
      },
      { maxActive, author: edit.author, origin: edit.origin },
    );
  }

  remove(userId: string, taskId: string): Promise<boolean> {
    return this.store.schedules.remove(taskId, userId);
  }

  async startRun(userId: string, taskId: string, maxActive: number, admin?: boolean): Promise<StartRunResult> {
    // "Executar agora" e um pedido da pessoa (spec #436): conta um e, sem vaga, e recusado como os outros.
    const usage = await this.reserve({ userId, admin });
    const result = await this.store.schedules.startExecution(taskId, userId, { maxActive, usage }).catch((error: unknown) => {
      throw refusedByLimit(error);
    });
    return result.outcome === "started" ? { outcome: "started", runId: result.run.id } : { outcome: result.outcome };
  }
}
