import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ListScheduledTasksUseCase } from "./list-scheduled-tasks.usecase";

export const listScheduledTasksOperation = {
  method: "GET",
  path: "/api/requests/scheduled",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/scheduled`: as tarefas agendadas do usuario (a lista saia da lista de tarefas, que nao tem mais linhas de
 * agente). Sob `/api/requests`, como o resto da area.
 */
export function listScheduledTasksRoute(list: Pick<ListScheduledTasksUseCase, "execute">): ApiRoute {
  return {
    ...listScheduledTasksOperation,
    handler: ({ actor }) => list.execute(actor),
  };
}
