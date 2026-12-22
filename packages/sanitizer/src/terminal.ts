/**
 * O que so serve para esconder ou reescrever texto, como o `ai-memory` o trata em `strip_control` (`sanitize.rs`): sequencias
 * de terminal, controles, sobreposicoes de direcao, caracteres de etiqueta e operadores matematicos invisiveis. Sem expressao
 * regular: cada varredura anda para a frente e nunca volta, entao um texto montado para isso custa linear.
 */

const between = (code: number, low: number, high: number) => code >= low && code <= high;

/**
 * Onde acaba a sequencia de terminal que comeca em `at` (um ESC), ou 0 quando ali nao ha uma completa. As tres formas do
 * `ai-memory`: CSI (`ESC [ parametros intermediarios final`), OSC (`ESC ] ... BEL` ou `ESC ] ... ESC \`) e as de dois
 * caracteres (`ESC M`). Uma CSI sem o byte final nem uma OSC sem o fim nao contam: so o ESC sai, como controle.
 */
export function terminalSequenceEnd(text: string, at: number): number {
  const kind = text.charCodeAt(at + 1);
  if (kind === 0x5b) {
    let index = at + 2;
    while (between(text.charCodeAt(index), 0x30, 0x3f)) index += 1;
    while (between(text.charCodeAt(index), 0x20, 0x2f)) index += 1;
    return between(text.charCodeAt(index), 0x40, 0x7e) ? index + 1 : 0;
  }
  if (kind === 0x5d) {
    for (let index = at + 2; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code === 0x07) return index + 1;
      if (code === 0x1b) {
        if (text.charCodeAt(index + 1) === 0x5c) return index + 2;
        break;
      }
    }
  }
  return between(kind, 0x40, 0x5a) || between(kind, 0x5c, 0x5f) ? at + 2 : 0;
}

/** Os controles que nao tem lugar num texto: C0 menos tab, quebra de linha e retorno; DEL; C1. */
export const isControl = (code: number): boolean =>
  between(code, 0x00, 0x08) || code === 0x0b || code === 0x0c || between(code, 0x0e, 0x1f) || between(code, 0x7f, 0x9f);

/** O que so serve para esconder: sobreposicoes de direcao (`U+202A..202E`, `U+2066..2069`), operadores invisiveis (`U+2061..2064`) e as etiquetas. */
const isHidingCode = (code: number): boolean =>
  between(code, 0x202a, 0x202e) || between(code, 0x2066, 0x2069) || between(code, 0x2061, 0x2064) || between(code, 0xe0000, 0xe007f);

/** O que a varredura remove sem olhar o lugar: controles e o que so serve para esconder. */
const isStripped = (code: number): boolean => isControl(code) || isHidingCode(code);

const FLAG = 0x1f3f4;
const TAG_CANCEL = 0xe007f;

/** O tamanho, em unidades UTF-16, das etiquetas que fecham uma bandeira de emoji (`U+1F3F4`, letras de etiqueta, cancelar) no comeco de `rest`; 0 se nao for uma sequencia inteira. */
function flagTagsLength(text: string, from: number): number {
  let index = from;
  for (;;) {
    const code = text.codePointAt(index);
    if (code === undefined) return 0;
    if (between(code, 0xe0020, 0xe007e)) {
      index += 2;
      continue;
    }
    return code === TAG_CANCEL && index > from ? index + 2 - from : 0;
  }
}

/** Ha algo que `stripHiddenText` tiraria? Uma passada sem alocar, para o texto comum nao pagar nada. */
function hasHiddenText(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (isControl(code) || between(code, 0x202a, 0x202e) || between(code, 0x2061, 0x2064) || between(code, 0x2066, 0x2069) || code === 0xfeff || code === 0xdb40) return true;
  }
  return false;
}

/**
 * O texto sem o que so serve para esconder ou reescrever: as sequencias de terminal inteiras (a cor, o titulo da janela), os
 * controles, as sobreposicoes de direcao, as etiquetas fora de uma bandeira de emoji, os operadores matematicos invisiveis e o
 * BOM que nao esta no comeco. ZWJ, ZWNJ, hifen suave, seletores de variacao e a marca de direcao ficam: escritas que precisam
 * deles (persa, indicas) e emojis compostos nao mudam. Sem nada a tirar, devolve o proprio texto.
 */
export function stripHiddenText(text: string): string {
  if (!hasHiddenText(text)) return text;
  let withoutSequences = "";
  let copied = 0;
  for (let at = text.indexOf("\u001b"); at !== -1; at = text.indexOf("\u001b", at + 1)) {
    const end = terminalSequenceEnd(text, at);
    if (end === 0) continue;
    withoutSequences += text.slice(copied, at);
    copied = end;
    at = end - 1;
  }
  const source = withoutSequences + text.slice(copied);

  let out = "";
  let index = 0;
  while (index < source.length) {
    const code = source.codePointAt(index) as number;
    const width = code > 0xffff ? 2 : 1;
    if (code === FLAG) {
      const tags = flagTagsLength(source, index + width);
      out += source.slice(index, index + width + tags);
      index += width + tags;
      continue;
    }
    if (!isStripped(code) && !(code === 0xfeff && index > 0)) out += source.slice(index, index + width);
    index += width;
  }
  return out;
}
