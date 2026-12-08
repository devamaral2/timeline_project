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
 * chama, entao, enquanto ele atende uma execucao agendada, nada que venha pelo MCP cria: uma execucao nao cria tarefas
 * agendadas. A tela e o assistente continuam criando.
 */
export function createScheduledTaskRoute(
  create: Pick<CreateScheduledTaskUseCase, "execute">,
  runOnHermes: () => Promise<boolean>,
): ApiRoute {
  return {
    ...createScheduledTaskOperation,
    handler: async ({ body, headers, actor }) => {
      if (headers["x-braid-via"] === "mcp" && await runOnHermes()) {
        throw new ConflictError(
          "Há uma execução agendada rodando no Hermes, e uma execução não cria tarefas agendadas. Tente de novo quando ela terminar.",
        );
      }
      return create.execute(body, actor);
    },
  };
}
