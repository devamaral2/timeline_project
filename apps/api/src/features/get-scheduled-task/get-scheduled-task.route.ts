import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { GetScheduledTaskUseCase } from "./get-scheduled-task.usecase";

export const getScheduledTaskOperation = {
  method: "GET",
  path: "/api/requests/scheduled/:taskId",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `GET /api/requests/scheduled/:taskId`: o detalhe da tarefa agendada, so para o dono. */
export function getScheduledTaskRoute(get: Pick<GetScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...getScheduledTaskOperation,
    handler: ({ params, actor }) => get.execute(params.taskId as string, actor),
  };
}
