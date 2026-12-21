import type { CreateScheduledTaskUseCase } from "../../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { runIdOf } from "../../http/run-header";

export const createScheduledTaskOperation = {
  method: "POST",
  path: "/api/requests/scheduled",
  status: 201,
  authentication: "gateway-session",
  idempotent: true,
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/scheduled`: cria a tarefa agendada (ADR 0036). Mora sob `/api/requests` para o gateway pedir a
 * mesma permissao de mandar um pedido ao assistente.
 */
export function createScheduledTaskRoute(create: Pick<CreateScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...createScheduledTaskOperation,
    handler: ({ body, actor, headers }) => create.execute(body, actor, runIdOf(headers)),
  };
}
