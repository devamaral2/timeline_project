import { expect, test } from "vitest";
import { type AnsiPiece, INITIAL_ANSI_STATE, readAnsi } from "./ansi";

const ESC = "\u001b";

/** Lê o texto de uma vez e devolve só as peças de texto como `tom:texto`, para as conferências ficarem curtas. */
function read(text: string): string[] {
  return readAnsi(INITIAL_ANSI_STATE, text).pieces.map(label);
}

function label(piece: AnsiPiece): string {
  return piece.kind === "text" ? `${piece.tone}:${piece.text}` : piece.kind;
}

test("as cores de sucesso, aviso e falha, normais e brilhantes, viram os tons do tema", () => {
  expect(read(`${ESC}[32mok${ESC}[0m`)).toEqual(["success:ok"]);
  expect(read(`${ESC}[92mok${ESC}[0m`)).toEqual(["success:ok"]);
  expect(read(`${ESC}[33maviso${ESC}[0m`)).toEqual(["warning:aviso"]);
  expect(read(`${ESC}[93maviso${ESC}[0m`)).toEqual(["warning:aviso"]);
  expect(read(`${ESC}[31mfalha${ESC}[0m`)).toEqual(["failure:falha"]);
  expect(read(`${ESC}[91mfalha${ESC}[0m`)).toEqual(["failure:falha"]);
});

test("esmaecido (2 e o cinza 90) vira o tom apagado, e o preto 30 também, para não sumir no tema escuro", () => {
  expect(read(`${ESC}[2mapagado`)).toEqual(["dim:apagado"]);
  expect(read(`${ESC}[90mcinza`)).toEqual(["dim:cinza"]);
  expect(read(`${ESC}[30mpreto`)).toEqual(["dim:preto"]);
});

test("as demais cores (azul, magenta, ciano, branco) ficam no tom padrão", () => {
  expect(read(`${ESC}[34ma${ESC}[35mb${ESC}[36mc${ESC}[37md`)).toEqual(["plain:abcd"]);
  expect(read(`${ESC}[94mclaro`)).toEqual(["plain:claro"]);
});

test("0, 39 e 22 desfazem: o reset tudo, o 39 a cor, o 22 o esmaecido", () => {
  expect(read(`${ESC}[31mum${ESC}[0mdois`)).toEqual(["failure:um", "plain:dois"]);
  expect(read(`${ESC}[31mum${ESC}[39mdois`)).toEqual(["failure:um", "plain:dois"]);
  expect(read(`${ESC}[2mum${ESC}[22mdois`)).toEqual(["dim:um", "plain:dois"]);
  expect(read(`${ESC}[32mum${ESC}[mdois`)).toEqual(["success:um", "plain:dois"]);
});

test("a cor vence o esmaecido e o esmaecido volta quando a cor sai", () => {
  expect(read(`${ESC}[2m${ESC}[31mum${ESC}[39mdois`)).toEqual(["failure:um", "dim:dois"]);
});

test("vários códigos num escape só valem juntos e o negrito, o sublinhado e o fundo são descartados", () => {
  expect(read(`${ESC}[1;4;31;47mx${ESC}[0m`)).toEqual(["failure:x"]);
  expect(read(`${ESC}[1mnegrito${ESC}[22m ${ESC}[4msub`)).toEqual(["plain:negrito sub"]);
  expect(read(`${ESC}[41mfundo`)).toEqual(["plain:fundo"]);
});

test("a cor de 256 e a RGB consomem os próprios parâmetros: só as 16 primeiras viram tom, e nada vaza para o código seguinte", () => {
  expect(read(`${ESC}[38;5;1mum`)).toEqual(["failure:um"]);
  expect(read(`${ESC}[38;5;10mum`)).toEqual(["success:um"]);
  expect(read(`${ESC}[38;5;200mum`)).toEqual(["plain:um"]);
  // 38;2;r;g;b não pode ser lido como 31 ("r" = 31) nem como 2 (esmaecido).
  expect(read(`${ESC}[38;2;31;2;32mum`)).toEqual(["plain:um"]);
  expect(read(`${ESC}[48;5;1;32mum`)).toEqual(["success:um"]);
  expect(read(`${ESC}[38:2::255:0:0mum`)).toEqual(["plain:um"]);
});

test("os demais escapes somem: CSI que não é cor, OSC (hiperlink) e o ESC solto", () => {
  expect(read(`a${ESC}[2Kb${ESC}[1;5Hc${ESC}[?25ld${ESC}[3Je`)).toEqual(["plain:abcde"]);
  expect(read(`${ESC}]8;;https://exemplo.com${ESC}\\link${ESC}]8;;${ESC}\\ fim`)).toEqual(["plain:link fim"]);
  expect(read(`${ESC}]0;titulo\u0007texto`)).toEqual(["plain:texto"]);
  expect(read(`${ESC}ctexto${ESC}(Bmais${ESC}7`)).toEqual(["plain:textomais"]);
  expect(read(`x${ESC}`)).toEqual(["plain:x"]);
});

test("um ESC seguido de controle ou de outro ESC descarta só o ESC: a quebra de linha fica e o escape seguinte se lê inteiro", () => {
  expect(read(`a${ESC}\nb`)).toEqual(["plain:a", "newline", "plain:b"]);
  expect(read(`${ESC}${ESC}[31mx`)).toEqual(["failure:x"]);
  expect(read(`a${ESC}\rb`)).toEqual(["plain:a", "return", "plain:b"]);
  expect(read(`${ESC}(\nb`)).toEqual(["newline", "plain:b"]);
});

test("controles de texto (sino, backspace, nulo) são descartados, a tabulação fica", () => {
  expect(read("a\u0007b\u0008c\u0000d\te\u007f")).toEqual(["plain:abcd\te"]);
});

test("a quebra de linha e o retorno de carro viram peças, e o \\r do \\r\\n não conta", () => {
  expect(read("um\ndois")).toEqual(["plain:um", "newline", "plain:dois"]);
  expect(read("um\r\ndois")).toEqual(["plain:um", "newline", "plain:dois"]);
  expect(read("10%\r20%\r30%")).toEqual(["plain:10%", "return", "plain:20%", "return", "plain:30%"]);
});

test("o tom atravessa a quebra de linha e os trechos seguintes, como no terminal", () => {
  const first = readAnsi(INITIAL_ANSI_STATE, `${ESC}[31mlinha 1\nlinha 2`);
  const second = readAnsi(first.state, "linha 3\n");

  expect(first.pieces.map(label)).toEqual(["failure:linha 1", "newline", "failure:linha 2"]);
  expect(second.pieces.map(label)).toEqual(["failure:linha 3", "newline"]);
});

test("um escape cortado no fim do trecho espera o resto no trecho seguinte, sem imprimir o que sobra", () => {
  const first = readAnsi(INITIAL_ANSI_STATE, `ok ${ESC}[3`);
  const second = readAnsi(first.state, "2mverde");
  const lonely = readAnsi(INITIAL_ANSI_STATE, ESC);

  expect(first.pieces.map(label)).toEqual(["plain:ok "]);
  expect(second.pieces.map(label)).toEqual(["success:verde"]);
  expect(readAnsi(lonely.state, "[31mx").pieces.map(label)).toEqual(["failure:x"]);
});

test("um OSC que não fecha dentro do trecho espera o fim no próximo, e um retorno de carro no fim espera o \\n", () => {
  const first = readAnsi(INITIAL_ANSI_STATE, `a${ESC}]8;;https://exemplo.com`);
  const second = readAnsi(first.state, `${ESC}\\b`);
  const carriage = readAnsi(INITIAL_ANSI_STATE, "x\r");
  const lineEnd = readAnsi(carriage.state, "\ny");

  expect(first.pieces.map(label)).toEqual(["plain:a"]);
  expect(second.pieces.map(label)).toEqual(["plain:b"]);
  expect(carriage.pieces.map(label)).toEqual(["plain:x"]);
  expect(lineEnd.pieces.map(label)).toEqual(["newline", "plain:y"]);
});

test("APC, DCS, SOS e PM são controles de texto: a carga some até o terminador, e o BEL só fecha o OSC", () => {
  for (const introducer of ["_", "P", "X", "^"]) {
    expect(read(`antes${ESC}${introducer}carga secreta${ESC}\\depois`)).toEqual(["plain:antesdepois"]);
    // BEL não é terminador destes: a carga segue até o `ESC \\`.
    expect(read(`a${ESC}${introducer}x\u0007y${ESC}\\b`)).toEqual(["plain:ab"]);
    // Não atravessam a linha.
    expect(read(`a${ESC}${introducer}carga\nb`)).toEqual(["plain:a", "newline", "plain:b"]);
  }
  expect(read(`a${ESC}]0;titulo\u0007b`)).toEqual(["plain:ab"]);
});

test("um controle de texto partido entre trechos (no meio da carga ou entre o ESC e a barra) espera o resto", () => {
  for (const introducer of ["_", "P", "X", "^"]) {
    const first = readAnsi(INITIAL_ANSI_STATE, `antes${ESC}${introducer}car`);
    const second = readAnsi(first.state, `ga${ESC}`);
    const third = readAnsi(second.state, "\\depois");
    expect(first.pieces.map(label)).toEqual(["plain:antes"]);
    expect(second.pieces).toEqual([]);
    expect(third.pieces.map(label)).toEqual(["plain:depois"]);
    expect(third.state.rest).toBe("");
  }
});

test("um escape que nunca fecha não cresce sem limite", () => {
  const huge = readAnsi(INITIAL_ANSI_STATE, `${ESC}]8;;${"a".repeat(10_000)}`);

  expect(huge.state.rest.length).toBe(0);
  expect(huge.pieces).toEqual([]);
});
