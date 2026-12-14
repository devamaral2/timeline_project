import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { DeleteScheduledTaskUseCase } from "./delete-scheduled-task.usecase";

export const deleteScheduledTaskOperation = {
  method: "DELETE",
  path: "/api/requests/scheduled/:taskId",
  status: 204,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `DELETE /api/requests/scheduled/:taskId`: cancela a tarefa agendada (a rotina), mantendo a thread (Finalizadas) e as execucoes
 * (ADR 0045; antes as excluia, ADR 0036). Sob `/api/requests` para o gateway pedir a permissao de quem escreve no agente, a
 * mesma de criar.
 */
export function deleteScheduledTaskRoute(remove: Pick<DeleteScheduledTaskUseCase, "execute">): ApiRoute {
  return {
    ...deleteScheduledTaskOperation,
    handler: ({ params, actor }) => remove.execute(params.taskId as string, actor),
  };
}
