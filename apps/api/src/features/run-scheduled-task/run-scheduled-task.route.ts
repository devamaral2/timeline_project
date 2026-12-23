import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { RunScheduledTaskUseCase } from "./run-scheduled-task.usecase";

export const runScheduledTaskOperation = {
  method: "POST",
  path: "/api/requests/scheduled/:taskId/runs",
  status: 202,
  authentication: "gateway-session",
  // Rodar a que aguarda ativacao e um pedido da pessoa (ADR 0081).
  sessionOnly: true,
  idempotent: true,
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/scheduled/:taskId/runs`: "Executar agora". Sob `/api/requests` para o gateway pedir a permissao de
 * um pedido ao assistente.
 */
export function runScheduledTaskRoute(run: Pick<RunScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...runScheduledTaskOperation,
    handler: ({ params, actor }) => run.execute(params.taskId as string, actor),
  };
}
