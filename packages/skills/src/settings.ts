import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type JsonArrayText,
  type JsonObjectText,
  type JsonTextNode,
  lineIndent,
  memberOf,
  parseJsonText,
} from "./json-text";

/**
 * O settings de projeto do Pi: `.pi/settings.json`. Duas coisas moram aqui.
 *
 * **Leitura** (usada pelo `context`): só `skills` interessa, e só o `!`/`+`/`-` dele mexe
 * no conjunto descoberto (ver `patterns.ts`).
 *
 * **Escrita** (usada pelo `sync`): a distribuição declarada chega ao Pi como padrões de
 * override, `!<nome>` para cada skill desligada, sem copiar diretório nenhum. A edição é
 * cirúrgica — o arquivo é lido como texto, só o valor de `skills` muda, e o resto fica
 * byte a byte como estava (outras chaves, ordem, indentação, comentários de formatação
 * que o JSON não tem mas o `git diff` agradece). Arquivo ilegível ou `skills` que não é
 * lista de textos é recusa: nada é sobrescrito.
 *
 * O Pi só lê este arquivo depois que o projeto é confiado (trust); o relatório do
 * `context` aplica o que está declarado e avisa disso, porque fora do trust o conjunto
 * real é outro.
 */
export const PI_PROJECT_SETTINGS = ".pi/settings.json";

/** A única chave do settings que o `sync` gerencia. */
export const PI_SKILLS_KEY = "skills";

export interface PiProjectSettings {
  /** Os padrões de `skills` como estão no arquivo, sem interpretação. */
  skills: string[];
}

/** `null` quando o arquivo não existe; erro legível quando existe e não serve. */
export function readPiProjectSettings(cwd: string): PiProjectSettings | null {
  const text = readPiSettingsText(cwd);
  if (text === null) {
    return null;
  }
  return { skills: parsePiSettings(text).patterns };
}

/** O texto do settings; `null` quando ele não existe. */
export function readPiSettingsText(cwd: string): string | null {
  try {
    return readFileSync(join(cwd, PI_PROJECT_SETTINGS), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw new Error(`Não consegui ler ${PI_PROJECT_SETTINGS}: ${reason(error)}`);
  }
}

export interface PiSettingsDocument {
  text: string;
  root: JsonObjectText;
  /** O membro `skills`, quando existe. */
  member: JsonObjectText["members"][number] | null;
  /** Os padrões declarados, na ordem do arquivo. */
  patterns: string[];
}

/**
 * Valida o texto do settings e localiza nele o membro `skills`. Erro legível quando o
 * JSON não serve — e, nesse caso, quem chamou não pode escrever nada.
 */
export function parsePiSettings(text: string): PiSettingsDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`${PI_PROJECT_SETTINGS} não é JSON válido: ${reason(error)}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${PI_PROJECT_SETTINGS} precisa ser um objeto JSON`);
  }

  let root: JsonTextNode;
  try {
    root = parseJsonText(text);
  } catch (error) {
    throw new Error(
      `${PI_PROJECT_SETTINGS}: não consegui localizar os trechos do arquivo (${reason(error)})`,
    );
  }
  if (root.kind !== "object") {
    throw new Error(`${PI_PROJECT_SETTINGS} precisa ser um objeto JSON`);
  }

  const duplicates = root.members.filter((member) => member.key === PI_SKILLS_KEY).length;
  if (duplicates > 1) {
    throw new Error(`${PI_PROJECT_SETTINGS}: a chave "${PI_SKILLS_KEY}" aparece mais de uma vez`);
  }

  const declared = (raw as Record<string, unknown>)[PI_SKILLS_KEY];
  if (declared === undefined) {
    return { text, root, member: null, patterns: [] };
  }
  if (!Array.isArray(declared) || declared.some((entry) => typeof entry !== "string")) {
    throw new Error(`${PI_PROJECT_SETTINGS}: "${PI_SKILLS_KEY}" precisa ser uma lista de textos`);
  }
  return {
    text,
    root,
    member: memberOf(root, PI_SKILLS_KEY),
    patterns: declared,
  };
}

export interface PiPatternsPlanOptions {
  /** Skills que a declaração desliga para o `pi`: cada uma ganha um `!<nome>`. */
  disable: readonly string[];
  /**
   * As skills canônicas do checkout. Só `!<nome>` com um nome desta lista é do `sync`:
   * padrão de glob, caminho, `+`/`-` ou nome desconhecido é de quem escreveu e fica.
   */
  managed: ReadonlySet<string>;
}

export interface PiPatternsPlan {
  /** Texto final do arquivo; `null` quando não existe e nada precisa ser gravado. */
  text: string | null;
  /** Os padrões depois da sincronização, na ordem em que ficam no arquivo. */
  patterns: string[];
  /** Padrões `!<nome>` que passaram a existir agora. */
  added: string[];
  /** Padrões `!<nome>` que saíram porque a skill foi religada. */
  removed: string[];
  /** Padrões `!<nome>` que já estavam lá. */
  unchanged: string[];
  /** Padrões que o `sync` não gerencia e não toca. */
  preserved: string[];
  changed: boolean;
}

/**
 * O plano do settings: quais `!<nome>` faltam, quais sobraram, e o texto novo do arquivo
 * quando alguma coisa muda. Função pura — quem escreve é o `sync`, depois de planejar os
 * dois providers.
 */
export function planPiPatterns(
  text: string | null,
  options: PiPatternsPlanOptions,
): PiPatternsPlan {
  const document = text === null ? null : parsePiSettings(text);
  const patterns = document?.patterns ?? [];
  const disable = [...new Set(options.disable)].sort();
  const wanted = disable.map((name) => `!${name}`);
  const managed = (pattern: string): boolean =>
    pattern.startsWith("!") && options.managed.has(pattern.slice(1));

  const removed = unique(patterns.filter((pattern) => managed(pattern) && !wanted.includes(pattern)));
  const kept = patterns.filter((pattern) => !removed.includes(pattern));
  const added = wanted.filter((pattern) => !kept.includes(pattern));
  const next = [...kept, ...added];
  const changed = added.length > 0 || removed.length > 0;

  return {
    text: changed ? withPatterns(text, document, next) : text,
    patterns: next,
    added,
    removed,
    unchanged: unique(wanted.filter((pattern) => kept.includes(pattern))),
    preserved: unique(next.filter((pattern) => !wanted.includes(pattern) && !managed(pattern))),
    changed,
  };
}

/**
 * O arquivo com a lista de padrões trocada: recorta só o valor de `skills` (ou insere o
 * membro, quando ele não existe) e devolve todo o resto intacto.
 */
function withPatterns(
  text: string | null,
  document: PiSettingsDocument | null,
  patterns: readonly string[],
): string {
  if (text === null || document === null) {
    return newDocument(patterns);
  }
  const { root, member } = document;
  if (member !== null && member.value.kind === "array") {
    return replaceArrayItems(text, member.value, patterns, root);
  }

  const memberIndent = memberIndentOf(text, root);
  const memberText = `"${PI_SKILLS_KEY}": ${freshArray(patterns, memberIndent)}`;
  const last = root.members[root.members.length - 1];
  if (last === undefined) {
    const closingIndent = lineIndent(text, root.end - 1);
    return `${text.slice(0, root.start + 1)}\n${memberIndent}${memberText}\n${closingIndent}${text.slice(root.end - 1)}`;
  }
  return `${text.slice(0, last.value.end)},\n${memberIndent}${memberText}${text.slice(last.value.end)}`;
}

/** Troca o conteúdo do array mantendo o estilo dele: uma linha fica uma linha, várias ficam várias. */
function replaceArrayItems(
  text: string,
  array: JsonArrayText,
  patterns: readonly string[],
  root: JsonObjectText,
): string {
  const inner = innerOf(text, array, patterns, root);
  return `${text.slice(0, array.start + 1)}${inner}${text.slice(array.end - 1)}`;
}

function innerOf(
  text: string,
  array: JsonArrayText,
  patterns: readonly string[],
  root: JsonObjectText,
): string {
  if (patterns.length === 0) {
    return "";
  }
  if (!text.slice(array.start + 1, array.end - 1).includes("\n")) {
    return patterns.map((pattern) => JSON.stringify(pattern)).join(", ");
  }
  const closingIndent = lineIndent(text, array.end - 1);
  const first = array.elements[0];
  const elementIndent =
    (first === undefined ? "" : lineIndent(text, first.start)) ||
    `${closingIndent}${memberIndentOf(text, root)}`;
  const lines = patterns.map((pattern) => `${elementIndent}${JSON.stringify(pattern)}`);
  return `\n${lines.join(",\n")}\n${closingIndent}`;
}

/** Um array novo, com os itens um nível abaixo da chave. */
function freshArray(patterns: readonly string[], memberIndent: string): string {
  const elementIndent = `${memberIndent}${memberIndent}`;
  const lines = patterns.map((pattern) => `${elementIndent}${JSON.stringify(pattern)}`);
  return `[\n${lines.join(",\n")}\n${memberIndent}]`;
}

/** O arquivo inteiro quando ele ainda não existe (só com skills a desligar). */
function newDocument(patterns: readonly string[]): string {
  const memberIndent = "  ";
  return `{\n${memberIndent}"${PI_SKILLS_KEY}": ${freshArray(patterns, memberIndent)}\n}\n`;
}

/** A indentação das chaves do objeto: a do primeiro membro, ou dois espaços. */
function memberIndentOf(text: string, root: JsonObjectText): string {
  const first = root.members[0];
  if (first === undefined) {
    return "  ";
  }
  return lineIndent(text, first.keyStart) || "  ";
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: string }).code === "ENOENT"
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
