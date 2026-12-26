/**
 * O texto como os padroes o leem, com a posicao de cada pedaco no texto original. Uma vista tira o que nao aparece ou que so
 * serve para esconder um valor (`Default_Ignorable_Code_Point`, controles e sequencias de terminal), junta os acentos em
 * duas partes (NFC) e, na vista decodificada, le uma camada de escapes de JSON (`\u0069`, `\n`, `\"`), como o `Shadows` do
 * `ai-memory`. Os padroes rodam em todas as vistas e os achados se somam: uma vista que cola o prefixo de uma chave numa
 * palavra (`chave` + invisivel + `sk-`) nao pode esconder o que o texto cru mostra. A mascara usa as posicoes para trocar
 * o trecho no texto original, sempre com o escape inteiro.
 */
import { isControl, terminalSequenceEnd } from "./terminal";

const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;
const MARK = /\p{M}/u;
/** O texto que ja nao tem nada a tirar nem a compor: a vista e ele mesmo. */
const PLAIN = /^[\t\n\r -~]*$/;
/** Ha um escape de JSON que se le: `\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t` ou `\u` com quatro digitos hexadecimais. */
const JSON_ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/;

export interface View {
  readonly text: string;
  /** A posicao no original onde comeca o trecho que a unidade `index` da vista representa. */
  start(index: number): number;
  /** A posicao no original logo depois desse trecho. */
  end(index: number): number;
}

/** O proprio texto como vista: cada posicao e a do original. */
export const identity = (text: string): View => ({ text, start: (index) => index, end: (index) => index + 1 });

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

const hexUnit = (text: string, at: number): number | undefined => {
  const digits = text.slice(at, at + 4);
  return /^[0-9a-fA-F]{4}$/.test(digits) ? Number.parseInt(digits, 16) : undefined;
};

/** O caractere que o escape de JSON em `at` (uma barra invertida) representa e o tamanho do escape; um substituto sozinho e texto. */
function jsonEscapeAt(text: string, at: number): { char: string; length: number } | undefined {
  const kind = text[at + 1];
  if (kind === undefined) return undefined;
  const simple = SIMPLE_ESCAPES[kind];
  if (simple !== undefined) return { char: simple, length: 2 };
  if (kind !== "u") return undefined;
  const unit = hexUnit(text, at + 2);
  if (unit === undefined) return undefined;
  if (unit < 0xd800 || unit > 0xdfff) return { char: String.fromCharCode(unit), length: 6 };
  if (unit > 0xdbff || text.slice(at + 6, at + 8) !== "\\u") return undefined;
  const low = hexUnit(text, at + 8);
  if (low === undefined || low < 0xdc00 || low > 0xdfff) return undefined;
  return { char: String.fromCharCode(unit, low), length: 12 };
}

interface Unit {
  char: string;
  from: number;
  to: number;
}

/** Os caracteres que sobram, cada um com o trecho do original que ele representa. Sequencias de terminal e invisiveis nao entram. */
function unitsOf(input: string, { decode, keepIgnorable }: ViewOptions): Unit[] {
  const units: Unit[] = [];
  let at = 0;
  while (at < input.length) {
    const code = input.codePointAt(at) as number;
    if (code === 0x1b) {
      at = terminalSequenceEnd(input, at) || at + 1;
      continue;
    }
    let char = String.fromCodePoint(code);
    let to = at + char.length;
    if (decode && code === 0x5c) {
      const read = jsonEscapeAt(input, at);
      if (read) {
        char = read.char;
        to = at + read.length;
      }
    }
    const from = at;
    at = to;
    if (isControl(char.codePointAt(0) as number) || (!keepIgnorable && INVISIBLE.test(char))) continue;
    units.push({ char, from, to });
  }
  return units;
}

/** Os acentos soltos juntam-se ao caractere de base e o conjunto vira NFC, para "é" digitado em duas partes casar igual. */
function composed(units: readonly Unit[], length: number): View {
  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let cluster = "";
  let from = 0;
  let to = 0;
  const flush = () => {
    if (!cluster) return;
    const text = cluster.length === 1 ? cluster : cluster.normalize("NFC");
    parts.push(text);
    for (let unit = 0; unit < text.length; unit += 1) {
      starts.push(from);
      ends.push(to);
    }
    cluster = "";
  };
  for (const unit of units) {
    if (cluster && MARK.test(unit.char)) {
      cluster += unit.char;
      to = unit.to;
      continue;
    }
    flush();
    cluster = unit.char;
    from = unit.from;
    to = unit.to;
  }
  flush();
  return { text: parts.join(""), start: (index) => starts[index] ?? length, end: (index) => ends[index] ?? length };
}

export interface ViewOptions {
  /** Le uma camada de escapes de JSON. */
  decode?: boolean;
  /** Deixa os invisiveis (menos os controles) no texto, como separadores: um invisivel entre duas palavras as mantem duas. */
  keepIgnorable?: boolean;
}

/** A vista de `input` sem o que nao aparece; com `decode`, tambem com os escapes de JSON lidos. */
export function viewOf(input: string, options: ViewOptions = {}): View {
  if (PLAIN.test(input) && !(options.decode && JSON_ESCAPE.test(input))) return identity(input);
  return composed(unitsOf(input, options), input.length);
}

/**
 * Todas as vistas em que os padroes rodam, na ordem em que respondem: a de sempre (sem o que esconde), a dos escapes de JSON
 * lidos (so quando o texto tem um), essa mesma com os invisiveis lidos como separadores (so quando um escape e um invisivel:
 * `Bearer a\u200bBearer b` sao duas palavras) e o texto cru (so quando ele difere da primeira). Um texto simples tem uma so.
 */
export function viewsOf(input: string): readonly View[] {
  const base = viewOf(input);
  const views = [base];
  if (JSON_ESCAPE.test(input)) {
    const decoded = viewOf(input, { decode: true });
    if (decoded.text !== base.text) views.push(decoded);
    const separated = viewOf(input, { decode: true, keepIgnorable: true });
    if (separated.text !== decoded.text) views.push(separated);
  }
  if (base.text !== input) views.push(identity(input));
  return views;
}

/** Os trechos do original que sao um escape de JSON inteiro, do primeiro ao ultimo: a mascara nao corta um ao meio. */
export function jsonEscapeSpans(input: string): readonly (readonly [number, number])[] {
  if (!JSON_ESCAPE.test(input)) return [];
  const spans: [number, number][] = [];
  for (let at = input.indexOf("\\"); at !== -1; at = input.indexOf("\\", at + 1)) {
    const read = jsonEscapeAt(input, at);
    if (!read) continue;
    spans.push([at, at + read.length]);
    at += read.length - 1;
  }
  return spans;
}
