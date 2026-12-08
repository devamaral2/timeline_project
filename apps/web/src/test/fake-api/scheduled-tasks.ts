import type { CreateScheduledTaskInput, ScheduledTaskDto, TaskDto } from "@repo/contracts";
import { createScheduledTaskInputSchema, scheduledTaskSchema } from "@repo/contracts/schemas";
import { nextRuns, scheduleProblem } from "@repo/timeline";
import { z } from "zod";
import type { FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { FAKE_PERSONAL_PROJECT, fakeProjectById } from "./projects";
import { taskFixture, toCard } from "./tasks";

/**
 * Área da tarefa agendada: criar e ler o detalhe, com as regras da API (agendamento que vale e no máximo 20 ativas). A
 * tarefa mora na mesma coleção das outras (`tasks`), e as execuções são as `cron_run` subtarefas dela.
 */

const MAX_ACTIVE = 20;
const ENDED = ["completed", "interrupted", "failed", "cancelled", "rolled_back"];

function create(request: FakeRequest, store: FakeStore): FakeResult {
  const input = request.body as CreateScheduledTaskInput;
  const now = new Date();
  if (scheduleProblem(input.schedule, now)) return { status: 400 };
  const project = input.projectId === undefined ? FAKE_PERSONAL_PROJECT : fakeProjectById(store, input.projectId);
  if (!project) return { status: 404 };
  const tasks = store.table<TaskDto>("tasks");
  const active = [...tasks.values()].filter((task) => task.kind === "cron" && !ENDED.includes(task.status ?? ""));
  if (active.length >= MAX_ACTIVE) return { status: 409 };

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
  if (!task || task.kind !== "cron" || !task.schedule) return { status: 404 };
  const runs = task.subtaskIds
    .flatMap((id) => {
      const run = tasks.get(id);
      return run?.kind === "cron_run" ? [run] : [];
    })
    .sort((a, b) => (b.startedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.createdAt))
    .slice(0, 50)
    .map((run) => ({ id: run.id, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt }));
  const body = {
    ...toCard(task),
    schedule: task.schedule,
    nextRunAt: nextRuns(task.schedule, new Date(task.updatedAt), 1)[0]?.toISOString(),
    runs,
  };
  return { status: 200, body: body as ScheduledTaskDto };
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
    { method: "GET", path: "/api/requests/scheduled/:taskId", output: scheduledTaskSchema, handle: read },
  ],
};
