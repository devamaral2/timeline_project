/**
 * Um leitor de JSON que guarda as posições de cada trecho. Existe por uma razão só: o
 * `sync` do Pi precisa mexer **apenas** na chave `skills` de `.pi/settings.json`, e
 * `JSON.parse` + `JSON.stringify` reformataria o arquivo inteiro. Com os offsets dá para
 * fazer recortes no texto original e deixar todo o resto byte a byte como estava.
 *
 * Não é um validador: quem chama valida com `JSON.parse` antes (as mensagens de erro do
 * settings vêm de lá). Ele só precisa concordar com o JSON sobre onde cada valor começa
 * e termina.
 */
export interface JsonObjectText {
  kind: "object";
  start: number;
  end: number;
  members: JsonMemberText[];
}

export interface JsonMemberText {
  key: string;
  keyStart: number;
  value: JsonTextNode;
}

export interface JsonArrayText {
  kind: "array";
  start: number;
  end: number;
  elements: JsonTextNode[];
}

export interface JsonStringText {
  kind: "string";
  start: number;
  end: number;
  value: string;
}

export interface JsonScalarText {
  kind: "scalar";
  start: number;
  end: number;
}

export type JsonTextNode = JsonObjectText | JsonArrayText | JsonStringText | JsonScalarText;

interface Cursor {
  text: string;
  index: number;
}

/** O valor do topo do arquivo; sobra de texto depois dele é erro. */
export function parseJsonText(text: string): JsonTextNode {
  const cursor: Cursor = { text, index: 0 };
  skipSpace(cursor);
  const node = parseValue(cursor);
  skipSpace(cursor);
  if (cursor.index !== text.length) {
    throw new Error(`sobrou texto na posição ${cursor.index}`);
  }
  return node;
}

/** O membro de um objeto pela chave (o primeiro, quando há chave repetida). */
export function memberOf(node: JsonObjectText, key: string): JsonMemberText | null {
  return node.members.find((member) => member.key === key) ?? null;
}

/**
 * O espaço em branco do começo da linha até `offset`, quando não há mais nada antes dele
 * na mesma linha; `""` quando o valor não começa a linha.
 */
export function lineIndent(text: string, offset: number): string {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const before = text.slice(lineStart, offset);
  return /^[ \t]*$/.test(before) ? before : "";
}

function skipSpace(cursor: Cursor): void {
  while (cursor.index < cursor.text.length && /\s/.test(cursor.text[cursor.index])) {
    cursor.index += 1;
  }
}

function charAt(cursor: Cursor): string {
  return cursor.text[cursor.index];
}

function parseValue(cursor: Cursor): JsonTextNode {
  const char = charAt(cursor);
  if (char === "{") {
    return parseObject(cursor);
  }
  if (char === "[") {
    return parseArray(cursor);
  }
  if (char === '"') {
    return parseString(cursor);
  }
  return parseScalar(cursor);
}

function parseObject(cursor: Cursor): JsonObjectText {
  const start = cursor.index;
  cursor.index += 1;
  const members: JsonMemberText[] = [];
  skipSpace(cursor);
  if (charAt(cursor) === "}") {
    cursor.index += 1;
    return { kind: "object", start, end: cursor.index, members };
  }
  while (true) {
    skipSpace(cursor);
    if (charAt(cursor) !== '"') {
      throw new Error(`esperava a chave de um objeto na posição ${cursor.index}`);
    }
    const key = parseString(cursor);
    skipSpace(cursor);
    if (charAt(cursor) !== ":") {
      throw new Error(`esperava ":" na posição ${cursor.index}`);
    }
    cursor.index += 1;
    skipSpace(cursor);
    const value = parseValue(cursor);
    members.push({ key: key.value, keyStart: key.start, value });
    skipSpace(cursor);
    if (charAt(cursor) === ",") {
      cursor.index += 1;
      continue;
    }
    if (charAt(cursor) === "}") {
      cursor.index += 1;
      return { kind: "object", start, end: cursor.index, members };
    }
    throw new Error(`esperava "," ou "}" na posição ${cursor.index}`);
  }
}

function parseArray(cursor: Cursor): JsonArrayText {
  const start = cursor.index;
  cursor.index += 1;
  const elements: JsonTextNode[] = [];
  skipSpace(cursor);
  if (charAt(cursor) === "]") {
    cursor.index += 1;
    return { kind: "array", start, end: cursor.index, elements };
  }
  while (true) {
    skipSpace(cursor);
    elements.push(parseValue(cursor));
    skipSpace(cursor);
    if (charAt(cursor) === ",") {
      cursor.index += 1;
      continue;
    }
    if (charAt(cursor) === "]") {
      cursor.index += 1;
      return { kind: "array", start, end: cursor.index, elements };
    }
    throw new Error(`esperava "," ou "]" na posição ${cursor.index}`);
  }
}

function parseString(cursor: Cursor): JsonStringText {
  const start = cursor.index;
  cursor.index += 1;
  while (cursor.index < cursor.text.length) {
    const char = cursor.text[cursor.index];
    if (char === "\\") {
      cursor.index += 2;
      continue;
    }
    if (char === '"') {
      cursor.index += 1;
      return {
        kind: "string",
        start,
        end: cursor.index,
        value: JSON.parse(cursor.text.slice(start, cursor.index)) as string,
      };
    }
    cursor.index += 1;
  }
  throw new Error(`texto entre aspas que não termina (posição ${start})`);
}

function parseScalar(cursor: Cursor): JsonScalarText {
  const start = cursor.index;
  while (cursor.index < cursor.text.length && !/[\s,\]}]/.test(cursor.text[cursor.index])) {
    cursor.index += 1;
  }
  if (cursor.index === start) {
    throw new Error(`esperava um valor na posição ${start}`);
  }
  return { kind: "scalar", start, end: cursor.index };
}
