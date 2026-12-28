import { CUSTOM_PROVIDER_LIMIT_CODE, CUSTOM_PROVIDER_URL_CODE } from "@repo/contracts/providers";
import { ApiRequestError } from "@/lib/api/client-request";
import { CUSTOM_API_TEXTS as TEXTS } from "./custom-texts";

/** O que dizer no pé do formulário quando a API personalizada não foi salva. */
export function customApiFailure(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return TEXTS.saveFailed;
  // Uma chave colada num campo de texto: o servidor diz o que achou.
  if (error.userText) return error.userText;
  if (error.code === CUSTOM_PROVIDER_LIMIT_CODE) return TEXTS.limit;
  if (error.code === CUSTOM_PROVIDER_URL_CODE) return TEXTS.urlInvalid;
  return error.kind === "not_found" ? TEXTS.gone : TEXTS.saveFailed;
}
