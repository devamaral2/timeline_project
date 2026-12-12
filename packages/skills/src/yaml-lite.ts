/**
 * Um leitor do subconjunto de YAML que os contratos deste repositório usam: mapas por
 * indentação, listas em bloco (`- item`) e em linha (`[a, b]`), escalares simples, aspas
 * e comentários. Não é um parser de YAML completo e não tenta ser: âncoras, aliases,
 * tags, mapas em linha e blocos de texto (`|`, `>`) são recusa explícita, para um
 * contrato que use um deles nunca ser lido pela metade.
 *
 * Existe porque o pacote não tem (nem precisa ter) uma dependência de YAML: o `doctor`
 * só precisa ler os catálogos de MCP e plugins e o metadado de cada skill. As mensagens
 * de erro citam linha e construção, nunca valor lido — o chamador pode mostrar a
 * mensagem sem risco de vazar um segredo.
 */
export type YamlValue = string | number | boolean | null | YamlValue[] | YamlObject;

export interface YamlObject {
  [key: string]: YamlValue;
}

export function isYamlObject(value: YamlValue): value is YamlObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface YamlLine {
  indent: number;
  content: string;
  line: number;
}

export function parseYamlLite(text: string): YamlValue {
  const lines = tokenize(text);
  if (lines.length === 0) {
    return null;
  }
  const [value, next] = parseBlock(lines, 0, lines[0].indent);
  if (next !== lines.length) {
    throw new Error(`linha ${lines[next].line}: estrutura inesperada`);
  }
  return value;
}

function tokenize(text: string): YamlLine[] {
  const lines: YamlLine[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const withoutCarriage = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const content = withoutCarriage.trim();
    if (content === "" || content.startsWith("#")) {
      return;
    }
    const indent = withoutCarriage.length - withoutCarriage.trimStart().length;
    const prefix = withoutCarriage.slice(0, indent);
    if (prefix.includes("\t")) {
      throw new Error(`linha ${line}: indentação com tab não é suportada`);
    }
    if (content === "---" || content === "...") {
      throw new Error(`linha ${line}: múltiplos documentos não são suportados`);
    }
    lines.push({ indent, content, line });
  });
  return lines;
}

function parseBlock(lines: YamlLine[], index: number, indent: number): [YamlValue, number] {
  const first = lines[index];
  if (first === undefined) {
    return [null, index];
  }
  if (first.indent < indent) {
    return [null, index];
  }
  return isSequenceItem(first.content)
    ? parseSequence(lines, index, indent)
    : parseMapping(lines, index, indent);
}

function parseMapping(lines: YamlLine[], index: number, indent: number): [YamlObject, number] {
  const object = Object.create(null) as YamlObject;
  let cursor = index;

  while (cursor < lines.length && lines[cursor].indent === indent) {
    const line = lines[cursor];
    if (isSequenceItem(line.content)) {
      throw new Error(`linha ${line.line}: esperava "chave: valor"`);
    }
    const match = /^([^:]+):(.*)$/.exec(line.content);
    if (match === null) {
      throw new Error(`linha ${line.line}: esperava "chave: valor"`);
    }
    const key = unquote(match[1].trim(), line.line);
    const rest = stripYamlComment(match[2]).trim();
    cursor += 1;

    if (rest === "") {
      const child = lines[cursor];
      const indentlessSequence =
        child !== undefined && child.indent === indent && isSequenceItem(child.content);
      if (child !== undefined && (child.indent > indent || indentlessSequence)) {
        const [value, next] = parseBlock(lines, cursor, child.indent);
        assignMapping(object, key, value, line.line);
        cursor = next;
      } else {
        assignMapping(object, key, null, line.line);
      }
      continue;
    }
    assignMapping(object, key, inlineValue(rest, line.line), line.line);
  }

  if (cursor < lines.length && lines[cursor].indent > indent) {
    throw new Error(`linha ${lines[cursor].line}: indentação inesperada`);
  }
  return [object, cursor];
}

function parseSequence(lines: YamlLine[], index: number, indent: number): [YamlValue[], number] {
  const items: YamlValue[] = [];
  let cursor = index;

  while (cursor < lines.length && lines[cursor].indent === indent) {
    const line = lines[cursor];
    if (!isSequenceItem(line.content)) {
      break;
    }
    const rest = line.content === "-" ? "" : line.content.slice(1).trim();
    cursor += 1;

    if (rest === "") {
      const child = lines[cursor];
      if (child !== undefined && child.indent > indent) {
        const [value, next] = parseBlock(lines, cursor, child.indent);
        items.push(value);
        cursor = next;
      } else {
        items.push(null);
      }
      continue;
    }
    if (/^[^:]+:(\s|$)/.test(rest)) {
      throw new Error(`linha ${line.line}: item de lista com mapa não é suportado`);
    }
    items.push(scalar(rest, line.line));
  }

  if (cursor < lines.length && lines[cursor].indent > indent) {
    throw new Error(`linha ${lines[cursor].line}: indentação inesperada`);
  }
  return [items, cursor];
}

function assignMapping(object: YamlObject, key: string, value: YamlValue, line: number): void {
  if (Object.hasOwn(object, key)) {
    throw new Error(`linha ${line}: chave duplicada no mapa`);
  }
  object[key] = value;
}

function isSequenceItem(content: string): boolean {
  return content === "-" || content.startsWith("- ");
}

function inlineValue(text: string, line: number): YamlValue {
  if (text.startsWith("[")) {
    return flowSequence(text, line);
  }
  if (text === "{}") {
    return {};
  }
  if (text.startsWith("{")) {
    throw new Error(`linha ${line}: mapa em linha não é suportado`);
  }
  if (text.startsWith("|") || text.startsWith(">")) {
    throw new Error(`linha ${line}: bloco de texto (| ou >) não é suportado`);
  }
  if (/^[&*!]/.test(text)) {
    throw new Error(`linha ${line}: âncoras, aliases e tags não são suportados`);
  }
  return scalar(text, line);
}

function flowSequence(text: string, line: number): YamlValue[] {
  if (!text.endsWith("]")) {
    throw new Error(`linha ${line}: lista em linha sem "]"`);
  }
  const inner = text.slice(1, -1).trim();
  if (inner === "") {
    return [];
  }
  return splitFlow(inner, line).map((item) => scalar(item.trim(), line));
}

/** Divide uma lista em linha nas vírgulas que não estão dentro de aspas. */
function splitFlow(text: string, line: number): string[] {
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const character of text) {
    if (quote !== null) {
      current += character;
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === ",") {
      items.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (quote !== null) {
    throw new Error(`linha ${line}: aspas não fechadas na lista em linha`);
  }
  items.push(current);
  return items;
}

function scalar(text: string, line: number): YamlValue {
  const value = stripYamlComment(text).trim();
  if (value === "") {
    return null;
  }
  if (value.startsWith('"') || value.startsWith("'")) {
    return unquote(value, line);
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (value === "null" || value === "~") {
    return null;
  }
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  return value;
}

/** Um comentário é `#` no começo de um valor ou depois de espaço, fora de aspas. */
export function stripYamlComment(text: string): string {
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== null) {
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "#" && (index === 0 || /\s/.test(text[index - 1]))) {
      return text.slice(0, index);
    }
  }
  return text;
}

function unquote(text: string, line: number): string {
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length === 1) {
      throw new Error(`linha ${line}: aspas não fechadas`);
    }
    try {
      return JSON.parse(text) as string;
    } catch {
      throw new Error(`linha ${line}: texto entre aspas inválido`);
    }
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length === 1) {
      throw new Error(`linha ${line}: aspas não fechadas`);
    }
    return text.slice(1, -1).replaceAll("''", "'");
  }
  return text;
}
