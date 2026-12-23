/**
 * O sanitizador: diz se um texto traz um valor sensivel de verdade e de que tipo, sem modelo, sem banco e sem rede. A API
 * e o worker o chamam antes de gravar ou de mandar um pedido a um servico externo. O valor achado nunca sai daqui: a
 * resposta so traz o tipo, e a mascara troca o trecho por uma marca.
 *
 * Padroes, camadas de texto e casos aproveitados do `ai-memory` (https://github.com/akitaonrails/ai-memory), licenca MIT, Copyright (c) 2026
 * Fabio Akita: ver `detectors.ts` e `fixtures/`.
 */
import { DETECTORS, type MaskKind, SENSITIVE_KINDS, type SensitiveKind } from "./detectors";
import { maskOf, maskedSpans } from "./spans";
import { stripHiddenText } from "./terminal";
import { viewsOf } from "./view";

export { type MaskKind, maskOf, SENSITIVE_KINDS, type SensitiveKind, stripHiddenText };
export { hasSecretMask, maskSecrets, type RecordEntry, type Sanitized, type SanitizedEntry, sanitizeEntries, sanitizeEntry, sanitizeForRecord, textEntry } from "./record";
export { createSecretStream, type ExactMask, type SecretStream, STREAM_HOLD_MAX_CHARS } from "./stream";

/**
 * O maior texto conferido, em caracteres (`length`). Fica acima do maior que um pedido aceita (20 mil, nos payloads das
 * execucoes); acima dele o texto e recusado por tamanho, nunca passa sem conferir.
 */
export const SANITIZER_MAX_CHARS = 32_000;

export type SanitizeResult =
  | { ok: true }
  | { ok: false; reason: "sensitive_data"; kind: SensitiveKind }
  | { ok: false; reason: "too_long" };

export function sanitize(text: string): SanitizeResult {
  if (text.length > SANITIZER_MAX_CHARS) return { ok: false, reason: "too_long" };
  const views = viewsOf(text);
  // Detector por detector, em ordem: o primeiro que acha da o tipo, qualquer que seja a vista.
  for (const detector of DETECTORS) {
    if (detector.group !== "refuse") continue;
    for (const view of views) {
      const [found] = detector.find(view.text);
      if (found) return { ok: false, reason: "sensitive_data", kind: found.kind as SensitiveKind };
    }
  }
  return { ok: true };
}

/**
 * O texto com cada trecho sensivel trocado por uma marca com o tipo, para registros, e sem o que so serve para esconder
 * texto (sequencias de terminal, controles, sobreposicoes de direcao, etiquetas, operadores invisiveis: `stripHiddenText`).
 * Usa tambem os padroes largos, que nunca recusam um pedido. Vale para texto de qualquer tamanho; sem nada a esconder nem a
 * tirar, devolve o proprio texto.
 */
export function maskSensitiveData(text: string): string {
  const parts: string[] = [];
  let copied = 0;
  for (const { kind, start, end } of maskedSpans(text, viewsOf(text), DETECTORS)) {
    parts.push(text.slice(copied, start), maskOf(kind));
    copied = end;
  }
  parts.push(text.slice(copied));
  // Juntado de uma vez: ver `HIDDEN` em `terminal.ts`.
  return stripHiddenText(parts.join(""));
}

/** O codigo de erro da execucao ou da resposta recusada: o que a aplicacao reconhece. */
export const SENSITIVE_DATA_ERROR = "sensitive_data";

/**
 * A recusa de quem sabe que ha um valor sensivel sem saber o tipo (o rotulo da roteadora). Fica fora de `SENSITIVE_KINDS`,
 * que sao os tipos que o sanitizador acha.
 */
export const UNTYPED_SENSITIVE_KIND = "other";
export type RefusalKind = SensitiveKind | typeof UNTYPED_SENSITIVE_KIND;
const REFUSAL_KINDS: readonly RefusalKind[] = [...SENSITIVE_KINDS, UNTYPED_SENSITIVE_KIND];

/** A mensagem de erro que a execucao recusada guarda (`agent_runs.error`): o codigo e o tipo, nunca o valor. */
export const sensitiveDataMessage = (kind: RefusalKind): string =>
  `${SENSITIVE_DATA_ERROR}: the request carries a sensitive value (${kind})`;

/** O tipo de uma mensagem de `sensitiveDataMessage`, para a tela dizer qual foi; `undefined` em qualquer outro erro. */
export function parseSensitiveDataMessage(message: string): RefusalKind | undefined {
  return REFUSAL_KINDS.find((kind) => message === sensitiveDataMessage(kind));
}
