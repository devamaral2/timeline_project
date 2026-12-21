import {
  isCancelledRequestStatus, isInterruptedRequestStatus, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE,
  PROMPT_INJECTION_CODE, SENSITIVE_DATA_CODE, sensitiveDataText,
} from "@repo/contracts";
import type { RequestStatus } from "@repo/contracts";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";

/** Por que um pedido falhou; cada codigo tem seu texto em `ERROR_TEXTS`. */
export type ChatFailureCode =
  | "invalid_input"
  | "forbidden"
  | "limit_reached"
  | "sensitive_data"
  | "model_key_missing"
  | "model_key_refused"
  | "model_retired"
  | "prompt_injection"
  | "conflict"
  | "unavailable"
  | "cancelled"
  | "interrupted"
  | "internal"
  | "connection_lost"
  | "connection_failed"
  | "session_expired";

export const ERROR_TEXTS: Record<ChatFailureCode, string> = {
  invalid_input: "Não consegui ler essa mensagem. Tente escrever de outro jeito.",
  forbidden: "Você não tem permissão para acessar esses dados.",
  limit_reached: "O pedido ficou grande demais e nada foi gravado. Tente dividir em partes menores.",
  // Sem o tipo; a recusa que o sabe traz o texto do servidor (`refusalText`, `failedRequestText`).
  sensitive_data: sensitiveDataText(),
  // O pedido que terminou assim traz o texto do servidor, que diz o provedor (`failedRequestText`).
  model_key_missing: "Falta a chave do provedor do modelo. Salve a chave em Configurações → Provedores.",
  model_key_refused: "O provedor do modelo recusou a sua chave. Salve outra em Configurações → Provedores.",
  model_retired: "Este modelo não está mais disponível. Escolha outro em Configurações → Provedores.",
  // Sem a origem; o pedido que terminou assim traz o texto do servidor, que diz de onde o conteudo veio.
  prompt_injection: "Parei a execução: um conteúdo externo tentava dar ordens ao agente.",
  conflict: "Os dados mudaram enquanto eu preparava a resposta. Nada foi gravado; tente de novo.",
  unavailable: "A IA está indisponível agora. Tente de novo em instantes.",
  cancelled: "Pedido cancelado.",
  interrupted: "Pedido interrompido.",
  internal: "Algo deu errado. Tente de novo.",
  connection_lost:
    "A conexão caiu antes da resposta. Se o pedido gravava algo, confira a agenda antes de reenviar.",
  connection_failed: "Não consegui conectar ao assistente. Tente de novo.",
  session_expired: "Sua sessão acabou. Entre de novo para continuar.",
};

/** O pedido que o usuario cancelou ou que o servidor interrompeu termina com o seu proprio aviso; os demais, com o codigo de erro. */
export function endCode(status: RequestStatus): "cancelled" | "interrupted" | undefined {
  if (isCancelledRequestStatus(status)) return "cancelled";
  if (isInterruptedRequestStatus(status)) return "interrupted";
  return undefined;
}

/** O texto que o usuário lê para um código de falha. O detalhe de agente usa o mesmo, sem outra tradução. */
export function agentFailureText(code: ChatFailureCode): string {
  return ERROR_TEXTS[code];
}

/** O aviso do pedido que terminou cancelado ou interrompido ("Pedido cancelado."); `undefined` para os demais status. */
export function agentEndText(status: RequestStatus): string | undefined {
  const code = endCode(status);
  return code ? agentFailureText(code) : undefined;
}

/** O mesmo aviso sem o ponto final, para a linha de estado ("Pedido cancelado"). */
export function agentEndLabel(status: RequestStatus): string | undefined {
  return agentEndText(status)?.replace(/\.$/, "");
}

/**
 * Falhas de rede ou de sessão: reenviar a mesma mensagem (mesmo id) não abre um segundo pedido, porque a API
 * devolve o que já aceitou. As demais são do pedido; "Tentar de novo" abre um pedido novo.
 */
export const RESUMABLE: ReadonlySet<ChatFailureCode> = new Set(["connection_failed", "connection_lost", "session_expired"]);

/** Os erros do modelo da pessoa que levam ao atalho de Configurações. */
export function isModelSettingsFailure(code: ChatFailureCode | string | undefined): code is "model_key_missing" | "model_key_refused" | "model_retired" {
  return code === "model_key_missing" || code === "model_key_refused" || code === "model_retired";
}

/** O texto que a API escreveu para recusar o envio (o dado sensivel, com o tipo); `undefined` nas demais falhas. */
export function refusalText(error: unknown): string | undefined {
  return error instanceof ApiRequestError || error instanceof ApiError ? error.userText : undefined;
}

/** O texto da falha de envio: o do servidor, quando ele o escreveu, ou o do codigo. */
export function startFailureText(error: unknown): string {
  return refusalText(error) ?? ERROR_TEXTS[startFailureCode(error)];
}

/**
 * As falhas em que o `message` do pedido diz o que o codigo sozinho nao diz: o tipo do dado sensivel, a origem do conteudo
 * barrado e, nos erros do modelo da pessoa, o provedor ou o modelo.
 */
export function explainedByServer(code: string | undefined): boolean {
  return code !== undefined && SERVER_TEXT_CODES.has(code);
}

const SERVER_TEXT_CODES: ReadonlySet<string> = new Set([
  SENSITIVE_DATA_CODE, PROMPT_INJECTION_CODE, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE,
]);

/** O texto de um pedido que terminou mal: o do servidor, quando so ele explica a falha; nas demais, o do codigo. */
export function failedRequestText(code: ChatFailureCode, message: string | undefined): string {
  return explainedByServer(code) && message ? message : ERROR_TEXTS[code];
}

/** Por que o envio do pedido falhou, do ponto de vista do chat. */
export function startFailureCode(error: unknown): ChatFailureCode {
  if (error instanceof ApiError && error.status === 401) return "session_expired";
  if ((error instanceof ApiRequestError || error instanceof ApiError) && error.code === SENSITIVE_DATA_CODE) return "sensitive_data";
  if ((error instanceof ApiRequestError || error instanceof ApiError) && isModelSettingsFailure(error.code)) return error.code;
  if (error instanceof ApiRequestError) {
    if (error.kind === "invalid_input") return "invalid_input";
    if (error.kind === "forbidden") return "forbidden";
    if (error.kind === "conflict") return "conflict";
    if (error.kind === "unavailable") return "unavailable";
  }
  return "connection_failed";
}
