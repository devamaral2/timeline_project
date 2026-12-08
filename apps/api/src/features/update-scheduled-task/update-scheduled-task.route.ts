import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { UpdateScheduledTaskUseCase } from "./update-scheduled-task.usecase";

export const updateScheduledTaskOperation = {
  method: "PUT",
  path: "/api/requests/scheduled/:taskId",
  status: 204,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `PUT /api/requests/scheduled/:taskId`: edita a tarefa agendada por inteiro ou, com um corpo so de `schedule`, so o
 * agendamento (ADR 0036). Sob `/api/requests` para o gateway pedir a permissao de quem escreve no agente, a mesma de
 * criar.
 */
export function updateScheduledTaskRoute(update: Pick<UpdateScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...updateScheduledTaskOperation,
    handler: ({ params, body, actor }) => update.execute(params.taskId as string, body, actor),
  };
}
