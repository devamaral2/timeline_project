import type {
  AgendaPageDto,
  CreateTaskInput,
  TaskCardDto,
  TaskDto,
  TaskPriority,
  TaskStatus,
  TagSuggestionDto,
  UpdateTaskInput,
} from "@repo/contracts";
import { apiRequest, newIdempotencyKey } from "./client-request";

/** Edição: a rota leva o `taskId`, então o corpo não o repete. `expectedRevision` vem da tarefa lida. */
export type EditTaskInput = Omit<UpdateTaskInput, "taskId">;

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const tasksRoutes = {
  listAgenda: "GET /api/tasks",
  listTrackedTasks: "GET /api/tasks/tracked",
  listReferenceTasks: "GET /api/tasks/reference",
  createTask: "POST /api/tasks",
  getTask: "GET /api/tasks/{taskId}",
  updateTask: "PATCH /api/tasks/{taskId}",
  deleteTask: "DELETE /api/tasks/{taskId}",
  suggestTags: "GET /api/tags",
} as const;

export interface AgendaWindow {
  from: string;
  to: string;
  tag?: string;
}

export interface TrackedFilters {
  status?: TaskStatus[];
  priority?: TaskPriority[];
  tag?: string;
  q?: string;
  longRunning?: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

/** A agenda de uma janela, com todas as páginas: segue o `nextCursor` até acabar. */
export async function listAgenda(window: AgendaWindow): Promise<TaskCardDto[]> {
  const items: TaskCardDto[] = [];
  let cursor: string | undefined;
  do {
    const page = await apiRequest<AgendaPageDto>("GET", "/api/tasks", {
      query: { from: window.from, to: window.to, tag: window.tag, cursor },
    });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return items;
}

export function listTrackedTasks(filters: TrackedFilters = {}): Promise<TaskCardDto[]> {
  return apiRequest<TaskCardDto[]>("GET", "/api/tasks/tracked", {
    query: {
      status: filters.status,
      priority: filters.priority,
      tag: filters.tag,
      q: filters.q,
      longRunning: filters.longRunning,
      from: filters.from,
      to: filters.to,
      limit: filters.limit,
    },
  });
}

/**
 * As tarefas Sem status (de referência) com início em `from` ou depois, por início crescente, no máximo 200, no mesmo cartão da
 * lista. É a aba Sem status; `from` é o começo do dia de hoje no fuso da timeline.
 */
export function listReferenceTasks(from: string): Promise<TaskCardDto[]> {
  return apiRequest<TaskCardDto[]>("GET", "/api/tasks/reference", { query: { from } });
}

/** Devolve o id da tarefa criada. Quem cria passa a chave de `newIdempotencyKey`, estável no formulário. */
export async function createTask(
  input: CreateTaskInput,
  options: { idempotencyKey: string },
): Promise<string> {
  const created = await apiRequest<{ taskId: string }>("POST", "/api/tasks", {
    body: input,
    idempotencyKey: options.idempotencyKey,
  });
  return created.taskId;
}

export function getTask(taskId: string): Promise<TaskDto> {
  return apiRequest<TaskDto>("GET", `/api/tasks/${encodeURIComponent(taskId)}`);
}

export function updateTask(taskId: string, input: EditTaskInput): Promise<void> {
  return apiRequest<void>("PATCH", `/api/tasks/${encodeURIComponent(taskId)}`, { body: input });
}

export function deleteTask(taskId: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/tasks/${encodeURIComponent(taskId)}`);
}

export function suggestTags(query: string, limit?: number): Promise<TagSuggestionDto[]> {
  return apiRequest<TagSuggestionDto[]>("GET", "/api/tags", { query: { query, limit } });
}

export { newIdempotencyKey };
