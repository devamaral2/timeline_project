import type { UpdateTaskInput } from "@repo/contracts";
import { assertExpectedRevision, assertTaskFields } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { UpdateTaskUseCase } from "./update-task.usecase";
import { DOCUMENT_CHARS, FOOD_TEXT_CHARS, LONG_TEXT_CHARS } from "../../http/input-limits";

export const updateTaskOperation = {
  method: "PATCH",
  path: "/api/tasks/:taskId",
  status: 204,
  authentication: "gateway-session",
  inputLimits: { text: { description: LONG_TEXT_CHARS, inputText: FOOD_TEXT_CHARS, body: DOCUMENT_CHARS } },
  // A retomada de uma execucao do agente repete a chamada com a mesma revisao: a chave devolve o primeiro resultado (ADR 0053).
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `PATCH /api/tasks/:taskId`: edita a tarefa e o que a acompanha numa transacao so. */
export function updateTaskRoute(updateTask: UpdateTaskUseCase): ApiRoute {
  return {
    ...updateTaskOperation,
    handler: async ({ params, body, actor }) => {
      assertTaskFields(body as Record<string, unknown>, true);
      assertExpectedRevision(body as { expectedRevision?: unknown });
      await updateTask.execute({ ...(body as UpdateTaskInput), taskId: params.taskId as string }, actor);
    },
  };
}
