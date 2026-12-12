import { isOpenAgentStatus, MAX_ACTIVE_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE,type AgentTaskStatus, type CreateScheduledTaskInput, type ScheduledTaskDto, type TaskDto, type UpdateScheduledTaskInput } from "@repo/contracts";
import { createScheduledTaskInputSchema, scheduledTaskSchema, updateScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { nextRuns, sameSchedule, scheduleProblem } from "@repo/timeline";
import { z } from "zod";
import type { FakeApi, FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { FAKE_PERSONAL_PROJECT, fakeProjectById } from "./projects";
import { taskFixture, toCard } from "./tasks";

/**
 * Área da tarefa agendada: criar, ler o detalhe, editar e excluir, com as regras da API (agendamento que vale e no máximo 20 ativas). A
 * tarefa mora na mesma coleção das outras (`tasks`), e as execuções são as `cron_run` subtarefas dela.
 */

const ENDED = ["completed", "interrupted", "failed", "cancelled", "rolled_back"];
const LIMIT: FakeResult = { status: 409, code: SCHEDULED_LIMIT_CODE };

const atLimit = (tasks: Map<string, TaskDto>) =>
  [...tasks.values()].filter((task) => task.kind === "cron" && !ENDED.includes(task.status ?? "")).length >= MAX_ACTIVE_SCHEDULED_TASKS;

/**
 * Edita por inteiro ou só o agendamento (aí nome, instrução e projeto ficam como estão). O agendamento diferente é
 * validado e faz a encerrada voltar a aguardar.
 */
function update(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = store.table<TaskDto>("tasks");
  const task = tasks.get(request.params.taskId ?? "");
  if (task?.kind !== "cron" || !task.schedule) return { status: 404 };
  const input = request.body as UpdateScheduledTaskInput;
  const rescheduled = !sameSchedule(task.schedule, input.schedule);
  if (rescheduled && scheduleProblem(input.schedule, new Date())) return { status: 400 };
  const edited = "name" in input
    ? {
        name: input.name,
        description: input.description,
        project: input.projectId === undefined ? FAKE_PERSONAL_PROJECT : fakeProjectById(store, input.projectId) ?? task.project,
      }
    : {};
  const revived = rescheduled && ENDED.includes(task.status ?? "");
  if (revived && atLimit(tasks)) return LIMIT;
  tasks.set(task.id, {
    ...task,
    ...edited,
    schedule: input.schedule,
    ...(revived ? { status: "queued" as const, finishedAt: undefined } : {}),
    updatedAt: new Date().toISOString(),
  });
  return { status: 204 };
}

function remove(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = store.table<TaskDto>("tasks");
  const task = tasks.get(request.params.taskId ?? "");
  if (task?.kind !== "cron") return { status: 404 };
  for (const id of task.subtaskIds) {
    if (tasks.get(id)?.kind === "cron_run") tasks.delete(id);
  }
  tasks.delete(task.id);
  return { status: 204 };
}

function create(request: FakeRequest, store: FakeStore): FakeResult {
  const input = request.body as CreateScheduledTaskInput;
  const now = new Date();
  if (scheduleProblem(input.schedule, now)) return { status: 400 };
  const project = input.projectId === undefined ? FAKE_PERSONAL_PROJECT : fakeProjectById(store, input.projectId);
  if (!project) return { status: 404 };
  const tasks = store.table<TaskDto>("tasks");
  if (atLimit(tasks)) return LIMIT;

  const id = store.nextId("agendada");
  tasks.set(id, taskFixture({
    id,
    actor: "agent",
    kind: "cron",
    status: "preparing",
    name: input.name,
    description: input.description,
    project,
    schedule: input.schedule,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }));
  return { status: 201, body: { taskId: id } };
}

function read(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = store.table<TaskDto>("tasks");
  const task = tasks.get(request.params.taskId ?? "");
  if (task?.kind !== "cron" || !task.schedule) return { status: 404 };
  return { status: 200, body: scheduledDto(task, tasks) };
}

/** `GET /api/requests/scheduled`: a lista que a S26 acrescenta (a de antes saia da lista de tarefas). Da mais nova para a mais antiga. */
function list(_request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = store.table<TaskDto>("tasks");
  const found = [...tasks.values()]
    .filter((task) => task.kind === "cron" && task.schedule)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map((task) => scheduledDto(task, tasks));
  return { status: 200, body: found };
}

function scheduledDto(task: TaskDto, tasks: Map<string, TaskDto>): ScheduledTaskDto {
  if (!task.schedule) throw new Error("tarefa agendada sem agendamento");
  const runs = task.subtaskIds
    .flatMap((id) => {
      const run = tasks.get(id);
      return run?.kind === "cron_run" ? [run] : [];
    })
    // A ordem da API: o início (ou a criação), e o id no empate.
    .sort((a, b) => (b.startedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, 50)
    .map((run) => ({ id: run.id, status: run.status, attempt: run.attempt ?? 1, startedAt: run.startedAt, finishedAt: run.finishedAt }));
  return {
    ...toCard(task),
    schedule: task.schedule,
    nextRunAt: nextRuns(task.schedule, new Date(task.updatedAt), 1)[0]?.toISOString(),
    runs,
  } as ScheduledTaskDto;
}

/** "Executar agora": a execução nasce aberta e a agendada passa a em execução; com uma aberta, 409. */
function run(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = store.table<TaskDto>("tasks");
  const task = tasks.get(request.params.taskId ?? "");
  if (task?.kind !== "cron") return { status: 404 };
  const open =task.subtaskIds.some((id) => {
    const child = tasks.get(id);
    return child?.kind === "cron_run" && isOpenAgentStatus(child.status as AgentTaskStatus);
  });
  if (open) return { status: 409 };

  const id = store.nextId("execucao-nova");
  const now = new Date().toISOString();
  tasks.set(id, taskFixture({
    id, actor: "agent", kind: "cron_run", status: "preparing", name: task.name, attempt: 1,
    parentTaskId: task.id, project: task.project, startedAt: now, createdAt: now, updatedAt: now,
  }));
  tasks.set(task.id, { ...task, status: "running", subtaskIds: [...task.subtaskIds, id] });
  return { status: 202, body: { runId: id } };
}

/**
 * Termina a execução, como o agente faria, e devolve a agendada à espera da próxima vez; a de uma única vez que já passou
 * do horário acaba junto, concluída ou falha.
 */
export function finishRun(api: FakeApi, runId: string, status: AgentTaskStatus = "completed"): void {
  const tasks = api.store.table<TaskDto>("tasks");
  const ended = tasks.get(runId);
  const parent = ended?.parentTaskId ? tasks.get(ended.parentTaskId) : undefined;
  if (!ended || !parent) throw new Error(`Execução ${runId} não existe na API falsa.`);
  const now = new Date();
  tasks.set(runId, { ...ended, status, finishedAt: now.toISOString() });
  const over = parent.schedule?.mode === "once" && nextRuns(parent.schedule, now, 1).length === 0;
  const final = status === "completed" ? "completed" : "failed";
  // `updatedAt` e o instante a partir do qual a leitura calcula a proxima vez.
  tasks.set(parent.id, { ...parent, status: over ? final : "queued", updatedAt: now.toISOString() });
}

export const scheduledTasksArea: FakeArea = {
  name: "tarefas agendadas",
  routes: [
    {
      method: "POST",
      path: "/api/requests/scheduled",
      input: createScheduledTaskInputSchema,
      output: z.object({ taskId: z.string() }).strict(),
      idempotent: true,
      handle: create,
    },
    { method: "GET", path: "/api/requests/scheduled", output: z.array(scheduledTaskSchema), handle: list },
    { method: "GET", path: "/api/requests/scheduled/:taskId", output: scheduledTaskSchema, handle: read },
    { method: "PUT", path: "/api/requests/scheduled/:taskId", input: updateScheduledTaskInputSchema, handle: update },
    { method: "DELETE", path: "/api/requests/scheduled/:taskId", handle: remove },
    {
      method: "POST",
      path: "/api/requests/scheduled/:taskId/runs",
      output: z.object({ runId: z.string() }).strict(),
      idempotent: true,
      handle: run,
    },
  ],
};
