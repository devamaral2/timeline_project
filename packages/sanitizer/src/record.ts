/**
 * O sanitizador dos registros (spec #534): o que vai ser guardado (atualizacao de execucao), impresso (log) ou mandado ao resumo sai sem
 * os segredos de formato conhecido (`SECRET_DETECTORS`). O tipo `Sanitized` so nasce aqui e no fluxo (`stream.ts`): quem grava o
 * exige, entao gravar um texto que nao passou por aqui nao compila.
 *
 * Diferente de `maskSensitiveData`, nada alem do segredo muda (nem as sequencias de terminal), e as vistas caras so se montam
 * quando ha o que elas revelem: um resultado de ferramenta de um megabyte passa por aqui.
 */
import { SECRET_DETECTORS } from "./detectors";
import { maskOf, maskedSpans } from "./spans";
import { identity, type View, viewOf } from "./view";

declare const SANITIZED: unique symbol;

/** Um valor que passou pelo sanitizador. */
export type Sanitized<T> = T & { readonly [SANITIZED]: true };

/** Uma linha de log de execucao antes do sanitizador. */
export interface RecordEntry {
  type: string;
  payload?: unknown;
}

/** A linha que se pode gravar: a carga passou pelo sanitizador. */
export interface SanitizedEntry {
  type: string;
  payload?: Sanitized<unknown>;
}

/** Caracteres que escondem um valor: so com eles vale montar a vista sem eles. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: os controles sao justamente o que se procura.
const HIDING = /[\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
/** Escapes que mudam as letras do valor: so eles pedem a leitura inteira dos escapes. */
const CODED_ESCAPE = /\\(?:u[0-9a-fA-F]{4}|\/)/;
/** `\n`, `\t` e companhia colam a letra do escape no valor que vem depois (`\nsk-...`): dois espacos separam sem mudar posicao. */
const LINE_ESCAPE = /\\[bfnrt]/g;

function recordViews(text: string): View[] {
  const views = [identity(text)];
  if (HIDING.test(text)) views.push(viewOf(text));
  if (CODED_ESCAPE.test(text)) views.push(viewOf(text, { decode: true }));
  else {
    const separated = text.replace(LINE_ESCAPE, "  ");
    if (separated !== text) views.push(identity(separated));
  }
  return views;
}

/** Os trechos do texto que sao segredo. */
export const secretSpans = (text: string) => maskedSpans(text, recordViews(text), SECRET_DETECTORS);

/** O texto de `text[from..to)` com os segredos trocados; um que comeca antes de `from` e trocado a partir de `from`. */
export function replaceSpans(text: string, spans: ReturnType<typeof secretSpans>, from = 0, to = text.length): string {
  const parts: string[] = [];
  let copied = from;
  for (const { kind, start, end } of spans) {
    if (end <= copied || start >= to) continue;
    parts.push(text.slice(copied, Math.max(copied, start)), maskOf(kind));
    copied = Math.min(end, to);
  }
  if (parts.length === 0) return text.slice(from, to);
  parts.push(text.slice(copied, to));
  return parts.join("");
}

/** O texto com cada segredo de formato conhecido trocado por uma marca com o tipo. Sem segredo, o proprio texto. */
export function maskSecrets(text: string): Sanitized<string> {
  return replaceSpans(text, secretSpans(text)) as Sanitized<string>;
}

/** As assinaturas opacas dos provedores (raciocinio cifrado): mexer nelas so as estraga. */
const OPAQUE_FIELDS = new Set(["textSignature", "thoughtSignature"]);
/** O que e cifrado dentro de uma assinatura que vem em JSON (o item de raciocinio do provedor). */
const OPAQUE_IN_SIGNATURE = new Set(["encrypted_content", "data", "signature", "reasoning_opaque"]);
/** Um nome de propriedade mais curto que isto nao guarda chave nenhuma. */
const MIN_KEY_CHARS = 16;

/** A assinatura do raciocinio em JSON, se for uma. */
function jsonSignature(signature: unknown): object | undefined {
  if (typeof signature !== "string" || (signature[0] !== "{" && signature[0] !== "[")) return undefined;
  try {
    return JSON.parse(signature) as object;
  } catch {
    return undefined;
  }
}

/**
 * O raciocinio do modelo. A assinatura em JSON e o item que o provedor pede de volta (sem ele a chamada de ferramenta fica sem
 * par): so o texto legivel dela muda. A opaca e conferida contra o raciocinio: mudado o texto, ela sai.
 */
function scrubThinking(block: Record<string, unknown>): unknown {
  const { thinkingSignature: signature, ...rest } = block;
  const clean = scrubFields(rest);
  const item = jsonSignature(signature);
  if (item) {
    const cleanItem = scrub(item, OPAQUE_IN_SIGNATURE);
    return clean === rest && cleanItem === item ? block : { ...clean, thinkingSignature: cleanItem === item ? signature : JSON.stringify(cleanItem) };
  }
  if (clean === rest) return block;
  return clean.thinking === block.thinking && signature !== undefined ? { ...clean, thinkingSignature: signature } : clean;
}

/** A copia so do que mudou: sem nada a trocar, o proprio valor. `opaque`: campos a mais que nao se leem. */
function scrub(value: unknown, opaque?: ReadonlySet<string>): unknown {
  if (typeof value === "string") return maskSecrets(value);
  if (typeof value !== "object" || value === null || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => scrub(item, opaque));
    return items.every((item, index) => item === value[index]) ? value : items;
  }
  // O resto vai como o JSON o veria: e assim que ele chega ao banco.
  const toJson = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") {
    const json: unknown = toJson.call(value);
    const clean = scrub(json, opaque);
    return clean === json ? value : clean;
  }
  const record = value as Record<string, unknown>;
  return record.type === "thinking" && typeof record.thinking === "string" ? scrubThinking(record) : scrubFields(record, opaque);
}

function scrubFields(record: Record<string, unknown>, opaque?: ReadonlySet<string>): Record<string, unknown> {
  let changed = false;
  const image = record.type === "image" && typeof record.data === "string";
  const entries = Object.entries(record).map(([key, item]): [string, unknown] => {
    if (OPAQUE_FIELDS.has(key) || opaque?.has(key) || (image && key === "data")) return [key, item];
    const cleanKey = key.length >= MIN_KEY_CHARS ? maskSecrets(key) : key;
    const clean = scrub(item, opaque);
    changed ||= cleanKey !== key || clean !== item;
    return [cleanKey, clean];
  });
  return changed ? Object.fromEntries(entries) : record;
}

/** A copia de `value` sem os segredos, em qualquer profundidade; os bytes de imagem e as assinaturas opacas ficam. */
export function sanitizeForRecord<T>(value: T): Sanitized<T> {
  return scrub(value) as Sanitized<T>;
}

/** Um pedaco de texto ao vivo que o fluxo (`createSecretStream`) ja limpou, sem varrer de novo (sozinho ele perde o contexto). */
export const textEntry = (delta: Sanitized<string>): SanitizedEntry => ({ type: "text", payload: { delta } as unknown as Sanitized<unknown> });

export function sanitizeEntry(entry: RecordEntry): SanitizedEntry {
  return entry.payload === undefined ? { type: entry.type } : { type: entry.type, payload: sanitizeForRecord(entry.payload) };
}

export const sanitizeEntries = (entries: readonly RecordEntry[]): SanitizedEntry[] => entries.map(sanitizeEntry);

/** O valor traz uma marca do sanitizador: o que esta guardado ja nao e o que foi pedido. */
export function hasSecretMask(value: unknown): boolean {
  if (typeof value === "string") return value.includes("[REDACTED:");
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(hasSecretMask);
}
