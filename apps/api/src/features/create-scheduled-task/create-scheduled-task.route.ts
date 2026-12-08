import type { CreateScheduledTaskUseCase } from "../../api-core/scheduled-tasks/create-scheduled-task.usecase";
import { ConflictError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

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
 *
 * A ferramenta `create_scheduled_task` do MCP chega com `x-braid-via: mcp`. O Hermes nao diz em nome de que pedido a
 * chama, entao, enquanto ele atende uma execucao agendada (uma execucao nao cria tarefas agendadas) ou o pedido de quem
 * nao e o dono do MCP, nada que venha pelo MCP cria. A tela e o assistente continuam criando.
 */
export function createScheduledTaskRoute(
  create: Pick<CreateScheduledTaskUseCase, "execute">,
  hermesMayNotSchedule: () => Promise<boolean>,
): ApiRoute {
  return {
    ...createScheduledTaskOperation,
    handler: async ({ body, headers, actor }) => {
      if (headers["x-braid-via"] === "mcp" && await hermesMayNotSchedule()) {
        throw new ConflictError(
          "O Hermes está atendendo uma execução agendada ou o pedido de outra pessoa, e nesses casos não cria tarefas agendadas. Tente de novo quando terminar.",
        );
      }
      return create.execute(body, actor);
    },
  };
}
