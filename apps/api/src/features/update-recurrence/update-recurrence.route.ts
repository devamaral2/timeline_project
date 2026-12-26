import type { UpdateRecurrenceInput } from "@repo/contracts";
import { assertExpectedRevision, assertRecurrenceTemplate } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { UpdateRecurrenceUseCase } from "./update-recurrence.usecase";
import { DOCUMENT_CHARS, FOOD_TEXT_CHARS, LONG_TEXT_CHARS } from "../../http/input-limits";

export const updateRecurrenceOperation = {
  method: "PATCH",
  path: "/api/recurrences/:recurrenceId",
  status: 204,
  authentication: "gateway-session",
  inputLimits: { text: { description: LONG_TEXT_CHARS, inputText: FOOD_TEXT_CHARS, body: DOCUMENT_CHARS } },
  // A retomada de uma execucao do agente repete a chamada com a mesma revisao: a chave devolve o primeiro resultado (ADR 0053).
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `PATCH /api/recurrences/:recurrenceId`: a serie do caminho muda de hoje em diante. */
export function updateRecurrenceRoute(updateRecurrence: UpdateRecurrenceUseCase): ApiRoute {
  return {
    ...updateRecurrenceOperation,
    handler: async ({ params, body, actor }) => {
      const input = body as Omit<UpdateRecurrenceInput, "recurrenceId">;
      assertExpectedRevision(input);
      assertRecurrenceTemplate(input.template, false);
      await updateRecurrence.execute({ ...input, recurrenceId: params.recurrenceId as string }, actor);
    },
  };
}
