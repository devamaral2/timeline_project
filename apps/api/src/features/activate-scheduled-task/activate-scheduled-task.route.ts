import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ActivateScheduledTaskUseCase } from "./activate-scheduled-task.usecase";

export const activateScheduledTaskOperation = {
  method: "POST",
  path: "/api/requests/scheduled/:taskId/activation",
  status: 204,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/scheduled/:taskId/activation`: a pessoa ativa a tarefa agendada que um agente criou ou editou
 * (ADR 0081). So a sessao: a chave de acesso e o token por execucao nao estao em `ACCESS_KEY_ROUTES` e sao recusados.
 */
export function activateScheduledTaskRoute(activate: Pick<ActivateScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...activateScheduledTaskOperation,
    handler: ({ params, actor }) => activate.execute(params.taskId as string, actor),
  };
}
