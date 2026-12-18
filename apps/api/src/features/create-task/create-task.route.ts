import type { CreateTaskInput } from "@repo/contracts";
import { assertTaskFields } from "../../api-core/http-input-validation";
import { CreateTaskUseCase } from "../../api-core/tasks/create-task.usecase";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { runIdOf } from "../../http/run-header";

export const createTaskOperation = {
  method: "POST",
  path: "/api/tasks",
  status: 201,
  authentication: "gateway-session",
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `POST /api/tasks`: cria a tarefa do usuario com os artefatos e a hierarquia que vieram. */
export function createTaskRoute(createTask: CreateTaskUseCase): ApiRoute {
  return {
    ...createTaskOperation,
    handler: ({ body, actor, headers }) => {
      assertTaskFields(body as Record<string, unknown>, false);
      // A execucao do agente que cria, posta pelo MCP a partir do token dela (como no `apply_changes`): so rotula o que nasce.
      const createdByRunId = runIdOf(headers);
      return createTask.execute(body as CreateTaskInput, actor, undefined, createdByRunId ? { createdByRunId } : {});
    },
  };
}
