import type { DailyReadingResult } from "@repo/contracts";
import { whatsappSummaryInputSchema } from "@repo/contracts/schemas";
import { artifactModelOf } from "@repo/domain";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { SaveWhatsAppSummaryUseCase } from "./save-whatsapp-summary.usecase";
import { DAILY_READING_BODY_LIMIT_BYTES } from "../../config/body-limits";
import { DOCUMENT_CHARS } from "../../http/input-limits";

export const saveWhatsAppSummaryOperation = {
  method: "POST",
  path: "/api/tasks/daily-reading/whatsapp-summary",
  status: 200,
  authentication: "gateway-session",
  inputLimits: { text: { markdown: DOCUMENT_CHARS } },
  bodyLimit: DAILY_READING_BODY_LIMIT_BYTES,
  // A retomada de uma execucao do agente repete a chamada (ADR 0053): a mesma chave devolve o mesmo resultado.
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** Quem escreveu, quando é um agente pelo MCP: os cabeçalhos do turno, como na criação de artefato. */
const MODEL_PROVIDER_HEADER = "x-braid-model-provider";
const MODEL_HEADER = "x-braid-model";

/**
 * `POST /api/tasks/daily-reading/whatsapp-summary`: guarda o resumo do dia das conversas do WhatsApp na tarefa
 * "Leitura diária" do dia. Quem manda é o agente, pelo MCP, por iniciativa dele.
 */
export function saveWhatsAppSummaryRoute(
  saveWhatsAppSummary: Pick<SaveWhatsAppSummaryUseCase, "execute">,
): ApiRoute {
  return {
    ...saveWhatsAppSummaryOperation,
    handler: ({ body, actor, headers }): Promise<DailyReadingResult> => {
      const parsed = whatsappSummaryInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const writer = artifactModelOf(headers[MODEL_PROVIDER_HEADER], headers[MODEL_HEADER]);
      return saveWhatsAppSummary.execute(parsed.data, actor, writer);
    },
  };
}
