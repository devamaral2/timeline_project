import type { CreateScheduledTaskInput, ScheduledTaskDto, UpdateScheduledTaskInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const scheduledTasksRoutes = {
  listScheduledTasks: "GET /api/requests/scheduled",
  createScheduledTask: "POST /api/requests/scheduled",
  getScheduledTask: "GET /api/requests/scheduled/{taskId}",
  runScheduledTask: "POST /api/requests/scheduled/{taskId}/runs",
  updateScheduledTask: "PUT /api/requests/scheduled/{taskId}",
  deleteScheduledTask: "DELETE /api/requests/scheduled/{taskId}",
  activateScheduledTask: "POST /api/requests/scheduled/{taskId}/activation",
} as const;

/** Devolve o id da tarefa criada. Quem cria passa a chave de `newIdempotencyKey`, estável no formulário. */
export async function createScheduledTask(input: CreateScheduledTaskInput, options: { idempotencyKey: string }): Promise<string> {
  const created = await apiRequest<{ taskId: string }>("POST", "/api/requests/scheduled", {
    body: input,
    idempotencyKey: options.idempotencyKey,
  });
  return created.taskId;
}

/** "Executar agora". Com uma execução já aberta, a API responde conflito; a mesma chave repete a mesma resposta. */
export async function runScheduledTask(taskId: string, options: { idempotencyKey: string }): Promise<string> {
  const started = await apiRequest<{ runId: string }>("POST", `/api/requests/scheduled/${encodeURIComponent(taskId)}/runs`, {
    idempotencyKey: options.idempotencyKey,
  });
  return started.runId;
}

/**
 * Com nome e instrução, edita a tarefa agendada por inteiro (sem `projectId` ela vai para `diario`). Só com o
 * agendamento, nome, instrução e projeto ficam como estão gravados.
 */
export function updateScheduledTask(taskId: string, input: UpdateScheduledTaskInput): Promise<void> {
  return apiRequest<void>("PUT", `/api/requests/scheduled/${encodeURIComponent(taskId)}`, { body: input });
}

/** A pessoa ativa a tarefa que um agente criou ou editou (ADR 0081); a que já está ativa fica como está. */
export function activateScheduledTask(taskId: string): Promise<void> {
  return apiRequest<void>("POST", `/api/requests/scheduled/${encodeURIComponent(taskId)}/activation`);
}

/** Exclui a tarefa agendada com as execuções; a que está em andamento é cancelada. */
export function deleteScheduledTask(taskId: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/requests/scheduled/${encodeURIComponent(taskId)}`);
}

/** A tarefa agendada com o agendamento, o próximo instante e as execuções recentes. */
export function getScheduledTask(taskId: string): Promise<ScheduledTaskDto> {
  return apiRequest<ScheduledTaskDto>("GET", `/api/requests/scheduled/${encodeURIComponent(taskId)}`);
}

/**
 * As tarefas agendadas do usuario, com o agendamento e as execucoes recentes de cada uma (S26: elas vivem no `agents.db` e
 * nao aparecem mais na lista de tarefas).
 */
export function listScheduledTasks(): Promise<ScheduledTaskDto[]> {
  return apiRequest<ScheduledTaskDto[]>("GET", "/api/requests/scheduled");
}
