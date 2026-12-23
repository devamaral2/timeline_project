import { ADMIN_ONLY_MODEL_CODE, FREE_LIMIT_REACHED_CODE } from "@repo/contracts";
import { ERROR_TEXTS } from "@/lib/agent-chat/chat-failures";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";

/**
 * A recusa do uso grátis nas telas que não são o chat (spec #436, ticket #493): "Executar agora" e o pedido de transcrição
 * respondem 403 `free_limit_reached` quando o total acabou, e `admin_only_model` num modelo do app que só o administrador usa.
 * Devolve o texto para a pessoa (o do servidor, que diz o total; senão o do código), ou `undefined` nas outras falhas. Quem a
 * mostra acrescenta o atalho para Modelos e agentes (`modelSettingsHref`).
 */
export function freeRefusalText(cause: unknown): string | undefined {
  if (!(cause instanceof ApiRequestError || cause instanceof ApiError)) return undefined;
  if (cause.code === FREE_LIMIT_REACHED_CODE) return cause.userText ?? ERROR_TEXTS.free_limit_reached;
  if (cause.code === ADMIN_ONLY_MODEL_CODE) return cause.userText ?? ERROR_TEXTS.admin_only_model;
  return undefined;
}
