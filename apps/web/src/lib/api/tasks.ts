import type {
  AgendaPageDto,
  CreateTaskInput,
  DeployRunSnapshot,
  DeployStepLogRead,
  TaskCardDto,
  TaskDto,
  TaskPriority,
  TaskSituation,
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
  createTask: "POST /api/tasks",
  getTask: "GET /api/tasks/{taskId}",
  getDeployRun: "GET /api/tasks/{taskId}/deploy",
  getDeployStepLog: "GET /api/tasks/{taskId}/deploy/steps/{stepId}/log",
  updateTask: "PATCH /api/tasks/{taskId}",
  deleteTask: "DELETE /api/tasks/{taskId}",
  setTaskSituation: "PUT /api/tasks/{taskId}/situation",
  suggestTags: "GET /api/tags",
} as const;

export interface AgendaWindow {
  from: string;
  to: string;
  actor?: "human" | "agent";
  tag?: string;
}

export interface TrackedFilters {
  /** Só a tarefa de pessoa: depois do corte (S22b) o trabalho de agente não é mais tarefa e a lista só guarda o legado. */
  actor?: "human";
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
      query: { from: window.from, to: window.to, actor: window.actor, tag: window.tag, cursor },
    });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return items;
}

export function listTrackedTasks(filters: TrackedFilters = {}): Promise<TaskCardDto[]> {
  return apiRequest<TaskCardDto[]>("GET", "/api/tasks/tracked", {
    query: {
      actor: filters.actor,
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

/** O detalhe de deploy da tarefa (ADR 0031): o último instantâneo que o pipeline relatou, sem texto de log. */
export function getDeployRun(taskId: string): Promise<DeployRunSnapshot> {
  return apiRequest<DeployRunSnapshot>("GET", `/api/tasks/${encodeURIComponent(taskId)}/deploy`);
}

/**
 * O log de uma etapa do deploy a partir de um deslocamento em bytes do arquivo (ADR 0031): só os pedaços novos, o
 * próximo deslocamento, se o teto cortou e se a etapa ainda roda.
 */
export function getDeployStepLog(taskId: string, stepId: string, offset: number): Promise<DeployStepLogRead> {
  return apiRequest<DeployStepLogRead>("GET", `/api/tasks/${encodeURIComponent(taskId)}/deploy/steps/${encodeURIComponent(stepId)}/log`, {
    query: { offset },
  });
}

export function updateTask(taskId: string, input: EditTaskInput): Promise<void> {
  return apiRequest<void>("PATCH", `/api/tasks/${encodeURIComponent(taskId)}`, { body: input });
}

export function deleteTask(taskId: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/tasks/${encodeURIComponent(taskId)}`);
}

/** O usuário decide o que fazer do pedido que terminou. Vale a última gravação; devolve o cartão atualizado. */
export function setTaskSituation(taskId: string, situation: TaskSituation): Promise<TaskCardDto> {
  return apiRequest<TaskCardDto>("PUT", `/api/tasks/${encodeURIComponent(taskId)}/situation`, { body: { situation } });
}

export function suggestTags(query: string, limit?: number): Promise<TagSuggestionDto[]> {
  return apiRequest<TagSuggestionDto[]>("GET", "/api/tags", { query: { query, limit } });
}

export { newIdempotencyKey };
