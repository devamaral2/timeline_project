import { ADMIN_ONLY_MODEL_CODE, ADMIN_ONLY_MODEL_MESSAGE, AdminOnlyModelError } from "@repo/agents/catalog";
import { FreeLimitReachedError, freeLimitMessage, OpenRunLimitError } from "@repo/agents/store";
import { FREE_LIMIT_REACHED_CODE, type FreeLimitReachedErrorBody, OPEN_RUN_LIMIT_CODE, type OpenRunLimitErrorBody } from "@repo/contracts";
import { HttpError } from "../../common/http-errors";

/** Sem vaga gratis, o erro proprio do pedido (`free_limit_reached`, com o usado e o limite); os demais sobem como sao. */
export function refusedByLimit(error: unknown): unknown {
  if (!(error instanceof FreeLimitReachedError)) return error;
  const details: Omit<FreeLimitReachedErrorBody, "error"> = { code: FREE_LIMIT_REACHED_CODE, used: error.used, limit: error.limit };
  return new HttpError(403, freeLimitMessage(error.limit), { ...details });
}

/** O modelo do app que so o administrador usa (#492), pedido por quem nao e: `403` com o `code` proprio; os demais erros sobem como sao. */
export function refusedByRole(error: unknown): unknown {
  if (!(error instanceof AdminOnlyModelError)) return error;
  return new HttpError(403, ADMIN_ONLY_MODEL_MESSAGE, { code: ADMIN_ONLY_MODEL_CODE });
}

/**
 * A pessoa no teto de execucoes abertas: `429` com o `code` proprio e o texto para ela; os demais erros sobem como sao. Quem
 * chama e o tratador de erros da API, um so, para valer em toda rota que cria execucao.
 */
export function refusedByOpenRunLimit(error: unknown): unknown {
  if (!(error instanceof OpenRunLimitError)) return error;
  const details: Omit<OpenRunLimitErrorBody, "error"> = { code: OPEN_RUN_LIMIT_CODE, limit: error.limit };
  return new HttpError(429, error.message, { ...details });
}
