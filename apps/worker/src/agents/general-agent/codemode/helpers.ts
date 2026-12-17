/**
 * Os helpers de script do codemode (`$unwrap`, `$json`, `$clip`, `$keep`, `$settled`), portados de
 * `pi-toolcraft/src/codemode-helpers.ts` (commit cf85178, do dono do repositorio: `~/Documents/projects/pi-toolcraft`; o
 * toolcraft nao traz arquivo de licenca, entao a atribuicao aqui e so a da origem). Mudancas da porta:
 *  - `$keep` precisa da capability `workspace` (`tools.write`) e de uma pasta da execucao (`keepDir`); sem elas diz o que falta.
 *    O laco roda no worker, que nao tem pasta de trabalho da execucao (o disco e o do box, ADR 0050), entao o toolcraft de dentro do pi (`artifacts.ts`) nao veio.
 *  - o marcador do `$clip` sai da saida em `CodemodeOutputItem` (os itens do pacote), sem reescrever o bloco `<console_output>`.
 *  - a ordem de injecao e a mesma: as funcoes entram no fim do script (hoisting), e as linhas do modelo ficam onde estao.
 */
import type { CodemodeOutputItem } from "./pi-codemode";

/** Nomes dos helpers injetados nos scripts. */
export const CODEMODE_HELPER_NAMES = ["$unwrap", "$json", "$clip", "$keep", "$settled"] as const;

/** Marcador que o `$clip` escreve em `console.log`; sai da saida antes de ela chegar ao modelo. */
export const CLIP_MARKER_PREFIX = "__CODEMODE_CLIP__:";

/** O texto que o prompt da capability traz sobre os helpers. */
export const CODEMODE_HELPERS_PROMPT = `Scripts receive hoisted helpers automatically (no import needed):
- $unwrap(result): { ok, data, text, error?, truncated?, fullOutputPath? } normalizes an MCP-style { content, isError, structuredContent } object, a bash result ({ output, exit_code }) and plain text.
- $json(text): { ok, value?, error?, preview } never throws; extracts JSON from plain, prefixed or fenced text.
- $clip(text, n, label?): cuts text with an explicit marker and records the clip in the manifest.
- $keep(label, value): Promise<path>; writes a large value to a file with tools.write (only when you have the workspace) and returns the path.
- $settled(promises, labels?): Promise<{ ok: { label, value }[], failed: { label, error }[] }> separates fulfilled and rejected calls with labels.`;

export interface ClipRecord {
  label: string;
  kept: number;
  total: number;
}

export interface CodemodeHelperInjection {
  code: string;
  injected: boolean;
  collisions: string[];
}

export interface CodemodeHelperInjectionOptions {
  /** A pasta onde o `$keep` grava os arquivos desta chamada; sem ela (ou sem `tools.write`) o `$keep` diz o que falta. */
  keepDir?: string;
}

function buildHelperSource(keepDir: string | undefined): string {
  const keepDirLiteral = JSON.stringify(keepDir ?? null);
  return String.raw`
function $unwrap(r) {
  if (r && typeof r === "object" && Array.isArray(r.content)) {
    var texts = [];
    for (var i = 0; i < r.content.length; i++) {
      var block = r.content[i];
      if (block && block.type === "text" && typeof block.text === "string") texts.push(block.text);
    }
    var text = texts.join("\n");
    var ok = r.isError !== true;
    var mcp = {
      ok: ok,
      data: r.structuredContent !== undefined ? r.structuredContent : text,
      text: text
    };
    if (!ok) mcp.error = text.length > 0 ? text : "Tool returned isError";
    return mcp;
  }
  if (
    r &&
    typeof r === "object" &&
    Object.prototype.hasOwnProperty.call(r, "exit_code") &&
    typeof r.output === "string"
  ) {
    var out = r.output;
    var exitOk = r.exit_code === 0;
    var bash = { ok: exitOk, data: out, text: out };
    if (!exitOk) bash.error = out.length > 0 ? out : "bash exited with code " + String(r.exit_code);
    if (r.truncated === true) bash.truncated = true;
    if (typeof r.full_output_path === "string") bash.fullOutputPath = r.full_output_path;
    return bash;
  }
  if (typeof r === "string") return { ok: true, data: r, text: r };
  var fallbackText;
  try {
    fallbackText = r === undefined ? "" : r === null ? "null" : JSON.stringify(r);
  } catch (error) {
    fallbackText = undefined;
  }
  if (fallbackText === undefined) fallbackText = String(r);
  return { ok: true, data: r, text: fallbackText };
}

function $json(s) {
  var text;
  try {
    if (typeof s === "string") {
      text = s;
    } else {
      text = JSON.stringify(s);
      if (text === undefined) text = String(s);
    }
  } catch (error) {
    text = "";
  }
  if (typeof text !== "string") text = "";
  var trimmed = text.trim();
  var preview = trimmed.length > 160 ? trimmed.slice(0, 159) + "…" : trimmed;
  var parseError = "Invalid JSON";
  function tryParse(candidate) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch (error) {
      parseError = error && error.message ? String(error.message) : String(error);
      return undefined;
    }
  }
  function extractJson(source) {
    for (var start = 0; start < source.length; start++) {
      var opening = source.charAt(start);
      if (opening !== "{" && opening !== "[") continue;
      var depth = 0;
      var inString = false;
      var escaped = false;
      for (var i = start; i < source.length; i++) {
        var ch = source.charAt(i);
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
          continue;
        }
        if (ch === "{" || ch === "[") {
          depth++;
        } else if (ch === "}" || ch === "]") {
          depth--;
          if (depth === 0) {
            var parsed = tryParse(source.slice(start, i + 1));
            if (parsed) return parsed;
            break;
          }
          if (depth < 0) break;
        }
      }
    }
    return undefined;
  }
  var direct = tryParse(trimmed);
  if (direct) return { ok: true, value: direct.value, preview: preview };
  var fence = "\x60\x60\x60";
  var fenceStart = trimmed.indexOf(fence);
  if (fenceStart !== -1) {
    var afterFence = trimmed.indexOf("\n", fenceStart);
    var fenceEnd = afterFence === -1 ? -1 : trimmed.indexOf(fence, afterFence + 1);
    if (afterFence !== -1 && fenceEnd !== -1) {
      var inner = trimmed.slice(afterFence + 1, fenceEnd).trim();
      var fenced = tryParse(inner);
      if (fenced) return { ok: true, value: fenced.value, preview: preview };
      var inside = extractJson(inner);
      if (inside) return { ok: true, value: inside.value, preview: preview };
    }
  }
  var extracted = extractJson(trimmed);
  if (extracted) return { ok: true, value: extracted.value, preview: preview };
  return { ok: false, error: parseError, preview: preview };
}

function $clip(s, n, label) {
  var text = typeof s === "string" ? s : String(s);
  if (typeof n !== "number" || !isFinite(n)) return text;
  var limit = Math.max(0, Math.floor(n));
  var total = text.length;
  if (limit >= total) return text;
  var name = typeof label === "string" && label.length > 0 ? label : "clip";
  try {
    console.log(${JSON.stringify(CLIP_MARKER_PREFIX)} + JSON.stringify({ label: name, kept: limit, total: total }));
  } catch (error) {}
  var kept = text.slice(0, limit);
  var separator = kept.length > 0 && kept.charAt(kept.length - 1) !== "\n" ? "\n" : "";
  return kept + separator + "[clipped: " + limit + " of " + total + " chars; full data in manifest]";
}

async function $keep(label, value) {
  var keepDir = ${keepDirLiteral};
  if (keepDir === null || typeof tools.write !== "function") {
    throw new Error("$keep needs the workspace capability (tools.write), which this run does not have: return the data, or cut it with $clip.");
  }
  var content;
  if (typeof value === "string") {
    content = value;
  } else {
    try {
      content = JSON.stringify(value, null, 2);
    } catch (error) {
      content = undefined;
    }
    if (content === undefined) content = String(value);
  }
  var rawLabel = label === undefined || label === null ? "value" : String(label);
  var safeLabel = rawLabel.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  if (safeLabel.length === 0) safeLabel = "value";
  $keep.count = ($keep.count || 0) + 1;
  var extension = typeof value === "string" ? ".txt" : ".json";
  var path = keepDir + "/" + safeLabel + "-" + $keep.count + extension;
  await tools.write({ path: path, content: content });
  return path;
}

async function $settled(promises, labels) {
  var list;
  try {
    list = Array.isArray(promises) ? promises : Array.from(promises);
  } catch (error) {
    list = [];
  }
  var results = await Promise.allSettled(list);
  var ok = [];
  var failed = [];
  for (var i = 0; i < results.length; i++) {
    var label = labels && labels[i] !== undefined && labels[i] !== null ? String(labels[i]) : "call " + (i + 1);
    var result = results[i];
    if (result.status === "fulfilled") {
      ok.push({ label: label, value: result.value });
    } else {
      var reason = result.reason;
      var message;
      try {
        message = reason && typeof reason === "object" && "message" in reason ? String(reason.message) : String(reason);
      } catch (error) {
        message = "Unknown error";
      }
      failed.push({ label: label, error: message });
    }
  }
  return { ok: ok, failed: failed };
}`.trim();
}

interface StrippedSource {
  text: string;
}

/**
 * Blank out comments, strings, template literals and regex bodies so declaration
 * detection only sees real identifiers.
 */
function stripNonCode(code: string): StrippedSource {
  let out = "";
  let i = 0;
  let previousSignificant = "";
  let lastWord = "";
  const regexKeywords = new Set([
    "return",
    "typeof",
    "case",
    "in",
    "of",
    "delete",
    "void",
    "throw",
    "new",
    "else",
    "do",
    "yield",
    "await",
  ]);
  const regexAllowedAfter = new Set([
    "",
    "(",
    "[",
    "{",
    ",",
    ";",
    ":",
    "=",
    "!",
    "?",
    "&",
    "|",
    "+",
    "-",
    "*",
    "%",
    "^",
    "~",
    "<",
    ">",
  ]);
  while (i < code.length) {
    const char = code[i];
    const next = code[i + 1];
    if (char === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < code.length && code[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
        out += code[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < code.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      out += " ";
      i++;
      while (i < code.length) {
        const current = code[i];
        if (current === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (current === quote) {
          out += " ";
          i++;
          break;
        }
        out += current === "\n" ? "\n" : " ";
        i++;
      }
      previousSignificant = "x";
      lastWord = "";
      continue;
    }
    if (
      char === "/" &&
      (regexAllowedAfter.has(previousSignificant) || regexKeywords.has(lastWord))
    ) {
      out += " ";
      i++;
      let inClass = false;
      while (i < code.length) {
        const current = code[i];
        if (current === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (current === "[") inClass = true;
        else if (current === "]") inClass = false;
        else if (current === "/" && !inClass) {
          out += " ";
          i++;
          break;
        }
        out += current === "\n" ? "\n" : " ";
        i++;
      }
      previousSignificant = "x";
      lastWord = "";
      continue;
    }
    out += char;
    if (/[A-Za-z0-9_$]/.test(char)) {
      lastWord += char;
      previousSignificant = char;
    } else if (!/\s/.test(char)) {
      lastWord = "";
      previousSignificant = char;
    }
    i++;
  }
  return { text: out };
}

/** Declarations in the script that would collide with an injected helper. */
export function findHelperNameCollisions(code: string): string[] {
  const { text } = stripNonCode(code);
  const collisions = new Set<string>();
  const direct =
    /\b(?:function\s*\*?\s*|class\s+|(?:const|let|var)\s+)(\$unwrap|\$json|\$clip|\$keep|\$settled)\b/g;
  for (const match of text.matchAll(direct)) {
    collisions.add(match[1]);
  }
  const destructured = /\b(?:const|let|var)\s*[{[]([^}\]]*)[}\]]\s*=/g;
  for (const match of text.matchAll(destructured)) {
    for (const name of CODEMODE_HELPER_NAMES) {
      if (match[1].includes(name)) collisions.add(name);
    }
  }
  return [...collisions];
}

function hasScriptBody(code: string): boolean {
  return code.trim().length > 0;
}

/**
 * Acrescenta as funcoes dos helpers no fim do script. Declaracoes sofrem hoisting, entao as linhas do modelo mantem os numeros
 * e o texto injetado depende so do `keepDir`: o mesmo script, na retomada, vira o mesmo codigo. Um script que ja declara um dos
 * nomes fica como esta.
 */
export function injectCodemodeHelpers(code: string, options: CodemodeHelperInjectionOptions = {}): CodemodeHelperInjection {
  if (!hasScriptBody(code)) return { code, injected: false, collisions: [] };
  const collisions = findHelperNameCollisions(code);
  if (collisions.length > 0) return { code, injected: false, collisions };
  const separator = code.endsWith("\n") ? "" : "\n";
  return { code: `${code}${separator}${buildHelperSource(options.keepDir)}\n`, injected: true, collisions: [] };
}

function parseClipRecord(line: string): ClipRecord | undefined {
  try {
    const value = JSON.parse(line.slice(CLIP_MARKER_PREFIX.length).trim()) as Partial<ClipRecord>;
    if (typeof value.label === "string" && Number.isFinite(value.kept) && Number.isFinite(value.total)) {
      return { label: value.label, kept: value.kept as number, total: value.total as number };
    }
  } catch {
    // Um marcador torto sai da saida do mesmo jeito.
  }
  return undefined;
}

/** Tira da saida as linhas de `console.log` que sao marcadores do `$clip` e devolve os cortes para o manifesto. */
export function stripClipMarkers(items: readonly CodemodeOutputItem[]): { items: CodemodeOutputItem[]; clips: ClipRecord[] } {
  const clips: ClipRecord[] = [];
  const kept: CodemodeOutputItem[] = [];
  for (const item of items) {
    if (item.type === "text" && item.console && item.text.trimStart().startsWith(CLIP_MARKER_PREFIX)) {
      const clip = parseClipRecord(item.text.trim());
      if (clip) clips.push(clip);
      continue;
    }
    kept.push(item);
  }
  return { items: kept, clips };
}

export function formatClipsLine(clips: readonly ClipRecord[]): string | undefined {
  if (clips.length === 0) return undefined;
  const shown = clips.slice(0, 3).map((clip) => `${clip.label || "clip"} ${clip.kept}/${clip.total} chars`);
  const extra = clips.length > 3 ? `; and ${clips.length - 3} more` : "";
  return `Clips: ${shown.join("; ")}${extra}`;
}

export function formatHelperCollisionWarning(collisions: readonly string[]): string | undefined {
  if (collisions.length === 0) return undefined;
  return `WARNING: codemode helpers were not injected because the script declares ${collisions.join(", ")}`;
}
