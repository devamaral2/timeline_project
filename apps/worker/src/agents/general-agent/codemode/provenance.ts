/**
 * O manifesto `<codemode_provenance>`, portado de `pi-toolcraft/src/provenance.ts` (commit cf85178, do dono do repositorio; o
 * toolcraft nao traz arquivo de licenca, entao a atribuicao aqui e so a da origem). Ele existe porque o script podia misturar os
 * dados de chamadas diferentes e injetar dado errado no contexto: o manifesto diz de qual chamada veio cada coisa.
 *
 * Mudancas da porta:
 *  - nao ha arquivo bruto (o codemode no worker nao guarda estado nem tem disco): cada chamada traz o tamanho do resultado, sem `raw=`;
 *  - `formatSize` e local (o toolcraft o importava do SDK do pi, que o codemode do worker nao usa, ADR 0052);
 *  - NOVO: a atribuicao dos valores do resultado. Para cada valor que o script devolveu (ou imprimiu), a linha diz qual chamada
 *    o trouxe (`#n`), ou que ele e ambiguo (duas chamadas devolveram o mesmo dado) ou que o script o calculou.
 */

import { maskSecrets } from "@repo/sanitizer";

export const PROVENANCE_TAG = "codemode_provenance";

export type NestedCallStatus = "ok" | "error" | "blocked";

export interface NestedCallProvenance {
  /** A ordem em que o script emitiu a chamada, de 1 em diante: o `n` da chave de idempotencia e o `#n` do manifesto. */
  sequence: number;
  toolName: string;
  argsSummary: string;
  status: NestedCallStatus;
  /** O tamanho do que a chamada devolveu ao script (ou do erro). */
  bytes: number;
  /** O texto que a chamada devolveu ao script: so serve para dizer de onde veio cada valor, nunca entra no manifesto. */
  resultText: string;
  errorPreview?: string;
}

/** Um valor escalar do resultado do script, com o caminho dele (`$.titulo`, `$[2]`, `text[1]`). */
export interface OutputLeaf {
  path: string;
  value: string | number;
}

export interface ProvenanceManifestInput {
  calls: readonly NestedCallProvenance[];
  codemodeSucceeded: boolean;
  outputText: string;
  outputBytes: number;
  leaves: readonly OutputLeaf[];
  truncatedByMaxOutputTokens: boolean;
  /** Linhas a mais de recursos auxiliares (os cortes do `$clip`, o aviso de colisao dos helpers). */
  helperLines?: readonly string[];
  maxCallLines?: number;
  maxValueLines?: number;
}

export const DEFAULT_MAX_CALL_LINES = 8;
export const DEFAULT_MAX_VALUE_LINES = 8;
const ARGS_SUMMARY_CHARS = 120;
const ERROR_PREVIEW_CHARS = 160;
const VALUE_PREVIEW_CHARS = 60;
const MAX_LEAVES = 200;
/** Abaixo disto, um valor so conta como vindo de uma chamada se for igual a um valor inteiro dela, nunca por estar contido no texto. */
const MIN_CONTAINED_CHARS = 4;
const MIN_WHOLE_TEXT_CHARS = 8;

const STATUS_ORDER: NestedCallStatus[] = ["ok", "error", "blocked"];

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function summarizeArgs(input: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(input ?? {}) ?? "{}";
  } catch {
    text = "{}";
  }
  // O segredo sai antes do corte: partido por ele, nao seria mais reconhecido na gravacao.
  text = maskSecrets(text);
  return text.length <= ARGS_SUMMARY_CHARS ? text : `${text.slice(0, ARGS_SUMMARY_CHARS - 1)}…`;
}

export function summarizeErrorText(text: string): string {
  const flat = maskSecrets(text).replace(/\s+/g, " ").trim();
  return flat.length <= ERROR_PREVIEW_CHARS ? flat : `${flat.slice(0, ERROR_PREVIEW_CHARS - 1)}…`;
}

function hasBareValue(text: string, word: "undefined" | "NaN"): boolean {
  const lineOnly = new RegExp(`^\\s*${word}\\s*$`, "m");
  const afterColon = new RegExp(`:\\s*${word}\\b`);
  const afterEquals = new RegExp(`=\\s*${word}\\b`);
  const bracketed = new RegExp(`(?:^|[\\[,])\\s*${word}\\s*(?=[,;\\]}])`, "m");
  return lineOnly.test(text) || afterColon.test(text) || afterEquals.test(text) || bracketed.test(text);
}

function hasQuotedUndefinedValue(text: string): boolean {
  return /(?::|\[|,)\s*"undefined"\s*(?=[,}\]])/.test(text) || /^\s*"undefined"\s*$/m.test(text);
}

/** `undefined`, `[object Object]` e `NaN` como valor na saida quase sempre sao um erro do script, nao um dado. */
export function detectFormatSignals(text: string): string[] {
  const signals: string[] = [];
  if (hasBareValue(text, "undefined") || hasQuotedUndefinedValue(text)) signals.push("undefined");
  if (text.includes("[object Object]")) signals.push("[object Object]");
  if (hasBareValue(text, "NaN")) signals.push("NaN");
  return signals;
}

function looksLikeJson(text: string): boolean {
  const start = text.trimStart()[0];
  return start === "{" || start === "[";
}

/** Os valores escalares (texto e numeros) de um valor JSON; um texto que e JSON entra pelo que contem. */
export function leavesOf(path: string, value: unknown, into: OutputLeaf[] = [], depth = 0): OutputLeaf[] {
  if (into.length >= MAX_LEAVES) return into;
  if (typeof value === "string") {
    if (looksLikeJson(value) && depth < 8) {
      try {
        return leavesOf(path, JSON.parse(value), into, depth + 1);
      } catch {
        // Nao era JSON: o texto e o proprio valor.
      }
    }
    if (value.trim().length > 0) into.push({ path, value });
  } else if (typeof value === "number" && Number.isFinite(value)) {
    into.push({ path, value });
  } else if (Array.isArray(value) && depth < 8) {
    value.forEach((item, index) => void leavesOf(`${path}[${index}]`, item, into, depth + 1));
  } else if (value !== null && typeof value === "object" && depth < 8) {
    for (const [key, item] of Object.entries(value)) leavesOf(`${path}${/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`}`, item, into, depth + 1);
  }
  return into;
}

interface CallIndex {
  sequence: number;
  exact: Set<string>;
  text: string;
}

function indexOfCall(call: NestedCallProvenance): CallIndex {
  const exact = new Set<string>();
  for (const leaf of leavesOf("$", call.resultText)) exact.add(String(leaf.value));
  exact.add(call.resultText.trim());
  return { sequence: call.sequence, exact, text: call.resultText };
}

function sourcesOf(leaf: OutputLeaf, index: readonly CallIndex[]): number[] {
  const text = String(leaf.value);
  return index
    .filter((call) => {
      if (call.exact.has(text)) return true;
      if (typeof leaf.value !== "string") return false;
      if (text.length >= MIN_CONTAINED_CHARS && call.text.includes(text)) return true;
      return call.text.trim().length >= MIN_WHOLE_TEXT_CHARS && text.includes(call.text.trim());
    })
    .map((call) => call.sequence);
}

function previewOf(value: string | number): string {
  const text = typeof value === "string" ? JSON.stringify(maskSecrets(value)) : String(value);
  return text.length <= VALUE_PREVIEW_CHARS ? text : `${text.slice(0, VALUE_PREVIEW_CHARS - 1)}…"`;
}

function countByStatus(calls: readonly NestedCallProvenance[]): string {
  const parts = STATUS_ORDER.flatMap((status) => {
    const count = calls.filter((call) => call.status === status).length;
    return count > 0 ? [`${count} ${status}`] : [];
  });
  return parts.length > 0 ? `Calls: ${calls.length} (${parts.join(", ")})` : "Calls: 0";
}

function formatCallLine(call: NestedCallProvenance): string {
  return `- #${call.sequence} ${call.toolName} ${call.argsSummary} ${call.status} ${formatSize(call.bytes)}`;
}

function swallowedErrorWarning(calls: readonly NestedCallProvenance[]): string | undefined {
  const failed = calls.filter((call) => call.status !== "ok");
  if (failed.length === 0) return undefined;
  const shown = failed.slice(0, 3).map((call) => `${call.toolName} (${call.status}${call.errorPreview ? `: ${call.errorPreview}` : ""})`);
  const extra = failed.length > shown.length ? `; and ${failed.length - shown.length} more` : "";
  return `WARNING: ${failed.length} nested tool call${failed.length === 1 ? "" : "s"} failed while the script completed; the error text was returned to the script as data: ${shown.join("; ")}${extra}`;
}

function valueLines(leaves: readonly OutputLeaf[], calls: readonly NestedCallProvenance[], maxLines: number): string[] {
  const index = calls.map(indexOfCall);
  const attributed = leaves.map((leaf) => ({ leaf, sources: sourcesOf(leaf, index) }));
  const copied = attributed.filter((entry) => entry.sources.length > 0);
  const computed = attributed.length - copied.length;
  const lines = copied.slice(0, maxLines).map(({ leaf, sources }) => {
    const from = sources.map((sequence) => `#${sequence}`).join(" or ");
    return `- ${leaf.path} = ${previewOf(leaf.value)} <- ${from}${sources.length > 1 ? " (ambiguous)" : ""}`;
  });
  if (copied.length > maxLines) {
    const rest = copied.length - maxLines;
    lines.push(`... and ${rest} more value${rest === 1 ? "" : "s"}`);
  }
  if (computed > 0) lines.push(`${computed} value${computed === 1 ? "" : "s"} computed by the script (not copied from a call)`);
  return lines;
}

/**
 * O manifesto: as chamadas de dentro do script (na ordem em que ele as emitiu, cada uma com os proprios argumentos, estado e
 * tamanho), de qual chamada veio cada valor do resultado, e os avisos (erro engolido, corte, formato). `undefined` quando nao ha
 * nada a dizer.
 */
export function formatProvenanceManifest(input: ProvenanceManifestInput): string | undefined {
  const calls = [...input.calls].sort((a, b) => a.sequence - b.sequence);
  const signals = detectFormatSignals(input.outputText);
  const helperLines = input.helperLines ?? [];
  if (calls.length === 0 && !input.truncatedByMaxOutputTokens && signals.length === 0 && helperLines.length === 0) return undefined;

  const maxCallLines = input.maxCallLines ?? DEFAULT_MAX_CALL_LINES;
  const lines: string[] = [countByStatus(calls)];
  lines.push(...calls.slice(0, maxCallLines).map(formatCallLine));
  if (calls.length > maxCallLines) {
    const rest = calls.length - maxCallLines;
    lines.push(`... and ${rest} more call${rest === 1 ? "" : "s"}`);
  }
  if (calls.length > 0) lines.push(...valueLines(input.leaves, calls, input.maxValueLines ?? DEFAULT_MAX_VALUE_LINES));
  if (calls.length > 0) {
    const rawBytes = calls.reduce((sum, call) => sum + call.bytes, 0);
    const percent = rawBytes > 0 ? Math.round((input.outputBytes / rawBytes) * 100) : 0;
    lines.push(`Output: ${formatSize(input.outputBytes)} of ${formatSize(rawBytes)} raw (${percent}%)`);
  }
  if (input.codemodeSucceeded) {
    const warning = swallowedErrorWarning(calls);
    if (warning) lines.push(warning);
  }
  if (input.truncatedByMaxOutputTokens) lines.push("Truncated by max_output_tokens: the full text was not saved (the service keeps no files); ask for less.");
  lines.push(...helperLines);
  if (signals.length > 0) lines.push(`Format warning: output contains ${signals.join(", ")}`);
  return [`<${PROVENANCE_TAG}>`, ...lines, `</${PROVENANCE_TAG}>`].join("\n");
}
