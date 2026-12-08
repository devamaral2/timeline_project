import type { CreateScheduledTaskInput, ScheduledTaskDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const scheduledTasksRoutes = {
  createScheduledTask: "POST /api/requests/scheduled",
  getScheduledTask: "GET /api/requests/scheduled/{taskId}",
  runScheduledTask: "POST /api/requests/scheduled/{taskId}/runs",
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

/** A tarefa agendada com o agendamento, o próximo instante e as execuções recentes. */
export function getScheduledTask(taskId: string): Promise<ScheduledTaskDto> {
  return apiRequest<ScheduledTaskDto>("GET", `/api/requests/scheduled/${encodeURIComponent(taskId)}`);
}
