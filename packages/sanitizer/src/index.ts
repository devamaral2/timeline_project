/**
 * O sanitizador: diz se um texto traz um valor sensivel de verdade e de que tipo, sem modelo, sem banco e sem rede. A API
 * e o worker o chamam antes de gravar ou de mandar um pedido a um servico externo. O valor achado nunca sai daqui: a
 * resposta so traz o tipo, e a mascara troca o trecho por uma marca.
 *
 * Padroes, camadas de texto e casos aproveitados do `ai-memory` (https://github.com/akitaonrails/ai-memory), licenca MIT, Copyright (c) 2026
 * Fabio Akita: ver `detectors.ts` e `fixtures/`.
 */
import { DETECTORS, type Finding, type MaskKind, SENSITIVE_KINDS, type SensitiveKind } from "./detectors";
import { stripHiddenText } from "./terminal";
import { jsonEscapeSpans, type View, viewsOf } from "./view";

export { type MaskKind, SENSITIVE_KINDS, type SensitiveKind, stripHiddenText };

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

export const maskOf = (kind: MaskKind): string => `[REDACTED:${kind}]`;

/** O escape de JSON que cobre a posicao `position` sem comecar nela, ou `undefined`: ali um trecho cortaria o escape ao meio. */
function escapeAround(escapes: readonly (readonly [number, number])[], position: number): readonly [number, number] | undefined {
  let low = 0;
  let high = escapes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [from, to] = escapes[middle] as readonly [number, number];
    if (position <= from) high = middle - 1;
    else if (position >= to) low = middle + 1;
    else return escapes[middle];
  }
  return undefined;
}

/** Os achados, em todas as vistas, em posicoes do texto original, do primeiro ao ultimo, com os que se cruzam juntados num so. */
function originalSpans(text: string): Finding[] {
  const escapes = jsonEscapeSpans(text);
  const found = viewsOf(text)
    .flatMap((view: View) =>
      DETECTORS.flatMap((detector, priority) =>
        detector.find(view.text).map((item) => ({
          kind: item.kind,
          start: escapeAround(escapes, view.start(item.start))?.[0] ?? view.start(item.start),
          end: escapeAround(escapes, view.end(item.end - 1))?.[1] ?? view.end(item.end - 1),
          priority,
        })),
      ),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: typeof found = [];
  for (const item of found) {
    const last = merged[merged.length - 1];
    if (!last || item.start >= last.end) {
      merged.push({ ...item });
      continue;
    }
    last.end = Math.max(last.end, item.end);
    if (item.priority < last.priority) Object.assign(last, { kind: item.kind, priority: item.priority });
  }
  return merged;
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
  for (const { kind, start, end } of originalSpans(text)) {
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
