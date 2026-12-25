import { ApiRequestError } from "@/lib/api/client-request";
import { VaultNotReadyError, VaultRateLimitError } from "@/lib/api/vault";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { vaultWaitLabel } from "./labels";

/** O que dizer junto do campo quando a chave não foi salva. */
export function saveFailure(error: unknown): string {
  if (error instanceof VaultRateLimitError) return TEXTS.rateLimited(vaultWaitLabel(error.retryAfterSeconds));
  if (error instanceof VaultNotReadyError) return TEXTS.notReadySave;
  if (error instanceof ApiRequestError && error.kind === "invalid_input") return TEXTS.invalidKey;
  return TEXTS.saveFailed;
}
