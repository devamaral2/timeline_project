/**
 * As teclas dos acentos que o teclado americano do Xvfb nao tem (ADR 0065), para quem controla a tela digitar em portugues e nas
 * linguas vizinhas. Cada par e a tecla sem e com o Shift, num codigo de tecla livre (`keycode any`), no formato do `xmodmap`.
 */
const KEYS: readonly (readonly [string, string])[] = [
  ["aacute", "Aacute"],
  ["agrave", "Agrave"],
  ["acircumflex", "Acircumflex"],
  ["atilde", "Atilde"],
  ["adiaeresis", "Adiaeresis"],
  ["eacute", "Eacute"],
  ["egrave", "Egrave"],
  ["ecircumflex", "Ecircumflex"],
  ["iacute", "Iacute"],
  ["oacute", "Oacute"],
  ["ocircumflex", "Ocircumflex"],
  ["otilde", "Otilde"],
  ["odiaeresis", "Odiaeresis"],
  ["uacute", "Uacute"],
  ["udiaeresis", "Udiaeresis"],
  ["ccedilla", "Ccedilla"],
  ["ntilde", "Ntilde"],
  ["ordfeminine", "masculine"],
  ["section", "degree"],
  ["questiondown", "exclamdown"],
  ["EuroSign", "sterling"],
];

export const keymapExpressions = (): string => `${KEYS.map(([plain, shifted]) => `keycode any = ${plain} ${shifted}`).join("\n")}\n`;
