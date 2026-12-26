import { RunFailedError } from "@repo/agents";
import { maskSensitiveData, sanitize, SANITIZER_MAX_CHARS, sensitiveDataMessage, stripHiddenText } from "@repo/sanitizer";

/**
 * O sanitizador na porta de cada handler que leva texto de uma pessoa a um modelo (#446): roda antes de qualquer chamada
 * externa, inclusive a resolucao do modelo (que pode renovar uma credencial). A mensagem leva o tipo do dado, nunca o valor.
 */
export function refusalOf(...texts: readonly string[]): string | undefined {
  for (const text of texts) {
    const result = sanitize(text);
    if (result.ok) continue;
    return result.reason === "too_long" ? `invalid_input: the text is longer than ${SANITIZER_MAX_CHARS} characters` : sensitiveDataMessage(result.kind);
  }
  return undefined;
}

/** Falha a execucao sem nova tentativa quando algum dos textos e recusado. */
export function refuseSensitiveData(...texts: readonly string[]): void {
  const message = refusalOf(...texts);
  if (message !== undefined) throw new RunFailedError(message, false);
}

/**
 * O texto livre da pessoa que vai a um modelo sem ser o pedido (os agentes dela, o pedido anterior): o valor sensivel vira
 * marca em vez de recusar, e sai o que so serve para esconder texto.
 */
export const cleanForModel = (text: string): string => (sanitize(text).ok ? stripHiddenText(text) : maskSensitiveData(text));
