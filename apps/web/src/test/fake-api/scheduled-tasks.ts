import {
  isOpenRequestStatus, MAX_ACTIVE_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE,
  type CreateScheduledTaskInput, type Schedule, type ScheduledRunDto, type ScheduledRunStatus, type ScheduledTaskDto, type UpdateScheduledTaskInput,
} from "@repo/contracts";
import { createScheduledTaskInputSchema, scheduledTaskSchema, updateScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { nextRuns, sameSchedule, scheduleProblem } from "@repo/timeline";
import { z } from "zod";
import type { FakeApi, FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { THREADS, type StoredThreadSituation } from "./agent-runs";
import { FAKE_PERSONAL_PROJECT, fakeProjectById } from "./projects";

/**
 * Área da tarefa agendada: criar, ler o detalhe, editar e excluir, com as regras da API (agendamento que vale e no máximo 20
 * ativas). A tarefa mora na própria coleção (`scheduled`, o `agents.db` da API) e leva as execuções dentro (`runs`).
 */

const SCHEDULED = "scheduled";
const ENDED = ["completed", "failed"];
const LIMIT: FakeResult = { status: 409, code: SCHEDULED_LIMIT_CODE };

/** Uma tarefa agendada completa para o seed: o que você não passa ganha o padrão de uma agendada que nunca rodou. */
export function scheduledFixture(overrides: Partial<ScheduledTaskDto> & { id: string; schedule: Schedule }): ScheduledTaskDto {
  return scheduledTaskSchema.parse({
    actor: "agent",
    kind: "cron",
    status: "preparing",
    priority: "medium",
    name: "Tarefa agendada",
    description: "",
    project: FAKE_PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    runs: [],
    ...overrides,
  });
}

const table = (store: FakeStore) => store.table<ScheduledTaskDto>(SCHEDULED);

const atLimit = (tasks: Map<string, ScheduledTaskDto>) =>
  [...tasks.values()].filter((task) => !ENDED.includes(task.status) && task.status !== "awaiting_activation").length >= MAX_ACTIVE_SCHEDULED_TASKS;

/**
 * Edita por inteiro ou só o agendamento (aí nome, instrução e projeto ficam como estão). O agendamento diferente é
 * validado e faz a encerrada voltar a aguardar.
 */
function update(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = table(store);
  const task = tasks.get(request.params.taskId ?? "");
  if (!task) return { status: 404 };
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
  const revived = rescheduled && ENDED.includes(task.status);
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
  const tasks = table(store);
  if (!tasks.has(request.params.taskId ?? "")) return { status: 404 };
  tasks.delete(request.params.taskId ?? "");
  // Cancelar a rotina (ADR 0045): a thread (o id da tarefa) e as execucoes ficam, a thread vai para Finalizadas e perde o agendamento.
  const id = request.params.taskId ?? "";
  const threads = store.table<StoredThreadSituation>(THREADS);
  threads.set(id, { ...threads.get(id), id, kind: "routine", situation: "finished", schedule: null });
  return { status: 204 };
}

function create(request: FakeRequest, store: FakeStore): FakeResult {
  const input = request.body as CreateScheduledTaskInput;
  const now = new Date();
  if (scheduleProblem(input.schedule, now)) return { status: 400 };
  const project = input.projectId === undefined ? FAKE_PERSONAL_PROJECT : fakeProjectById(store, input.projectId);
  if (!project) return { status: 404 };
  const tasks = table(store);
  if (atLimit(tasks)) return LIMIT;

  const id = store.nextId("agendada");
  tasks.set(id, scheduledFixture({
    id,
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
  const task = table(store).get(request.params.taskId ?? "");
  if (!task) return { status: 404 };
  return { status: 200, body: withNextRun(task) };
}

/** `GET /api/requests/scheduled`: da mais nova para a mais antiga. */
function list(_request: FakeRequest, store: FakeStore): FakeResult {
  const found = [...table(store).values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map(withNextRun);
  return { status: 200, body: found };
}

function withNextRun(task: ScheduledTaskDto): ScheduledTaskDto {
  // A ordem da API: o início (ou a criação), e o id no empate.
  const runs = [...task.runs].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? "") || b.id.localeCompare(a.id)).slice(0, 50);
  // A que aguarda ativacao nao tem proxima vez (ADR 0081).
  const waits = task.status === "awaiting_activation";
  return { ...task, runs, nextRunAt: waits ? undefined : nextRuns(task.schedule, new Date(task.updatedAt), 1)[0]?.toISOString() };
}

/** "Executar agora": a execução nasce aberta e a agendada passa a em execução; com uma aberta, 409. */
function run(request: FakeRequest, store: FakeStore): FakeResult {
  const tasks = table(store);
  const task = tasks.get(request.params.taskId ?? "");
  if (!task) return { status: 404 };
  if (task.runs.some((item) => isOpenRequestStatus(item.status))) return { status: 409 };

  const id = store.nextId("execucao-nova");
  const now = new Date().toISOString();
  const opened: ScheduledRunDto = { id, status: "queued", attempt: 1, startedAt: now };
  tasks.set(task.id, { ...task, status: task.status === "awaiting_activation" ? task.status : "running", runs: [...task.runs, opened] });
  return { status: 202, body: { runId: id } };
}

/**
 * Termina a execução, como o agente faria, e devolve a agendada à espera da próxima vez; a de uma única vez que já passou
 * do horário acaba junto, concluída ou falha.
 */
export function finishRun(api: FakeApi, runId: string, status: ScheduledRunStatus = "completed"): void {
  const tasks = table(api.store);
  const parent = [...tasks.values()].find((task) => task.runs.some((item) => item.id === runId));
  if (!parent) throw new Error(`Execução ${runId} não existe na API falsa.`);
  const now = new Date();
  const runs = parent.runs.map((item) => (item.id === runId ? { ...item, status, finishedAt: now.toISOString() } : item));
  const over = parent.schedule.mode === "once" && nextRuns(parent.schedule, now, 1).length === 0;
  const final = status === "completed" ? "completed" : "failed";
  // `updatedAt` e o instante a partir do qual a leitura calcula a proxima vez.
  tasks.set(parent.id, { ...parent, runs, status: over ? final : "queued", updatedAt: now.toISOString() });
}

/**
 * A ativacao pela pessoa: a tarefa deixa de aguardar, e a thread dela (o mesmo id) tambem. A que passaria do teto de ativas
 * e recusada como na API; a que ja esta ativa fica como esta.
 */
function activate(request: FakeRequest, store: FakeStore): FakeResult {
  const id = request.params.taskId ?? "";
  const tasks = table(store);
  const task = tasks.get(id);
  const threads = store.table<StoredThreadSituation>(THREADS);
  const thread = threads.get(id);
  if (!task && !thread?.schedule) return { status: 404 };
  const waits = task?.status === "awaiting_activation" || thread?.schedule?.awaitingActivation === true;
  if (!waits) return { status: 204 };
  if (atLimit(tasks)) return LIMIT;
  if (task) tasks.set(id, { ...task, status: "preparing", updatedAt: new Date().toISOString() });
  if (thread?.schedule) {
    const nextRunAt = nextRuns(thread.schedule.rule, new Date(), 1)[0]?.toISOString() ?? null;
    threads.set(id, { ...thread, schedule: { ...thread.schedule, awaitingActivation: false, nextRunAt } });
  }
  return { status: 204 };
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
    { method: "POST", path: "/api/requests/scheduled/:taskId/activation", handle: activate },
    {
      method: "POST",
      path: "/api/requests/scheduled/:taskId/runs",
      output: z.object({ runId: z.string() }).strict(),
      idempotent: true,
      handle: run,
    },
  ],
};
