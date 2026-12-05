/**
 * As cores do terminal no log da etapa (ADR 0031), como função pura: sem React nem CSS. O texto vira peças (texto com
 * tom, quebra de linha e retorno de carro) e o tom é um dos cinco do tema (padrão, sucesso, aviso, falha e esmaecido);
 * os demais escapes (outras cores, negrito, cursor, hiperlink) são descartados e nunca chegam à tela. O Android
 * confere a porta Kotlin contra a fixture gerada daqui (`scripts/mobile/fixtures/deploy-log.ts`).
 */

/** O tom de um trecho de log: a cor do terminal reduzida às cinco do tema. */
export type DeployLogTone = "plain" | "success" | "warning" | "failure" | "dim";

/** Uma peça do texto lido: um trecho com o tom dele, o fim de uma linha ou um retorno de carro (volta ao começo da linha). */
export type AnsiPiece = { kind: "text"; text: string; tone: DeployLogTone } | { kind: "newline" } | { kind: "return" };

/**
 * O que o terminal lembra de um trecho para o seguinte: a cor e o esmaecido ligados e o que sobrou de um escape (ou de um
 * retorno de carro) cortado no fim do trecho, que espera o resto antes de ser lido.
 */
export interface AnsiState {
  readonly color: DeployLogTone | null;
  readonly faint: boolean;
  readonly rest: string;
}

export const INITIAL_ANSI_STATE: AnsiState = { color: null, faint: false, rest: "" };

/** Um escape aberto que passa disto sem fechar é descartado, para um log estranho não crescer a memória sem limite. */
const MAX_OPEN_ESCAPE = 4096;

const ESC = "\u001b";
const BEL = "\u0007";

/** As oito cores base (30 a 37 e 90 a 97, na ordem preto, vermelho, verde, amarelo, azul, magenta, ciano, branco). */
const BASE_TONES: readonly DeployLogTone[] = ["dim", "failure", "success", "warning", "plain", "plain", "plain", "plain"];

const toneOf = (state: AnsiState): DeployLogTone => state.color ?? (state.faint ? "dim" : "plain");

/** Aplica os parâmetros de um `ESC [ ... m`. Cor de 256 e RGB consomem os parâmetros deles; só as 16 primeiras viram tom. */
function applySgr(state: AnsiState, params: string): AnsiState {
  let { color, faint } = state;
  const units = params === "" ? ["0"] : params.split(";");
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index] ?? "";
    const code = unit === "" ? 0 : Number.parseInt(unit, 10);
    if (unit.includes(":")) {
      // Forma com subparâmetros (38:2::r:g:b): a unidade inteira é o código; só as cores estendidas importam e são descartadas.
      if (code === 0) {
        color = null;
        faint = false;
      }
    } else if (code === 38 || code === 48 || code === 58) {
      const mode = Number.parseInt(units[index + 1] ?? "", 10);
      const extra = mode === 5 ? 2 : mode === 2 ? 4 : units.length;
      if (code === 38) {
        const palette = Number.parseInt(units[index + 2] ?? "", 10);
        color = mode === 5 && palette >= 0 && palette < 16 ? (BASE_TONES[palette % 8] ?? null) : null;
      }
      index += extra;
    } else if (code === 0) {
      color = null;
      faint = false;
    } else if (code === 2) faint = true;
    else if (code === 22) faint = false;
    else if (code === 39) color = null;
    else if (code >= 30 && code <= 37) color = BASE_TONES[code - 30] ?? null;
    else if (code >= 90 && code <= 97) color = BASE_TONES[code - 90] ?? null;
  }
  return { color, faint, rest: "" };
}

/** Onde termina o CSI que começa em `from` (logo depois do `ESC [`): o índice do byte final, ou -1 se o trecho acabou antes. */
function csiEnd(input: string, from: number): number {
  let index = from;
  while (index < input.length) {
    const code = input.charCodeAt(index);
    if (code >= 0x40 && code <= 0x7e) return index;
    if (code < 0x20 || code > 0x3f) return index - 1; // sequência inválida: descarta o que já leu
    index += 1;
  }
  return -1;
}

/**
 * Onde termina o controle de texto que começa em `from` (logo depois do introdutor): o último índice dele, ou -1 se não
 * fechou. O OSC (`ESC ]`) fecha em BEL ou `ESC \`; os demais (APC `ESC _`, DCS `ESC P`, SOS `ESC X`, PM `ESC ^`) só em
 * `ESC \`. Nenhum atravessa a linha: descarta o que já leu.
 */
function stringEnd(input: string, from: number, belCloses: boolean): number {
  for (let index = from; index < input.length; index += 1) {
    if (belCloses && input[index] === BEL) return index;
    if (input[index] === ESC) {
      if (index + 1 >= input.length) return -1;
      if (input[index + 1] === "\\") return index + 1;
    }
    if (input[index] === "\n") return index - 1; // um OSC não atravessa a linha: descarta o que já leu
  }
  return -1;
}

/**
 * Lê um trecho do log: devolve as peças dele e o estado para o trecho seguinte. Um trecho pode acabar no meio de um
 * escape; o começo dele fica em `state.rest` e é lido junto com o próximo. O retorno de carro seguido de `\n` não conta (é o
 * fim de linha do Windows); sozinho, vira a peça `return`.
 */
export function readAnsi(state: AnsiState, text: string): { pieces: AnsiPiece[]; state: AnsiState } {
  const input = state.rest + text;
  const pieces: AnsiPiece[] = [];
  let current: AnsiState = { ...state, rest: "" };
  let run = "";
  let runTone = toneOf(current);

  const flush = () => {
    if (run !== "") pieces.push({ kind: "text", text: run, tone: runTone });
    run = "";
  };
  const append = (slice: string) => {
    const tone = toneOf(current);
    if (tone !== runTone) {
      flush();
      runTone = tone;
    }
    run += slice;
  };
  const carry = (from: number): AnsiState => ({ ...current, rest: input.length - from > MAX_OPEN_ESCAPE ? "" : input.slice(from) });

  let index = 0;
  let plainFrom = 0;
  while (index < input.length) {
    const char = input[index] as string;
    const code = input.charCodeAt(index);
    const special = char !== "\t" && (code < 0x20 || code === 0x7f);
    if (!special) {
      index += 1;
      continue;
    }
    append(input.slice(plainFrom, index));
    if (char === "\n") {
      flush();
      pieces.push({ kind: "newline" });
      index += 1;
    } else if (char === "\r") {
      if (index + 1 >= input.length) {
        flush();
        return { pieces, state: carry(index) };
      }
      if (input[index + 1] !== "\n") {
        flush();
        pieces.push({ kind: "return" });
      }
      index += 1;
    } else if (char === ESC) {
      const next = input[index + 1];
      if (next === undefined) {
        flush();
        return { pieces, state: carry(index) };
      }
      if (next === "[") {
        const end = csiEnd(input, index + 2);
        if (end === -1) {
          flush();
          return { pieces, state: carry(index) };
        }
        if (input[end] === "m") current = applySgr(current, input.slice(index + 2, end));
        index = end + 1;
      } else if (next === "]" || next === "_" || next === "P" || next === "X" || next === "^") {
        // Controle de texto: a carga dele nunca chega à tela, nem partida entre dois trechos.
        const end = stringEnd(input, index + 2, next === "]");
        if (end === -1) {
          flush();
          return { pieces, state: carry(index) };
        }
        index = end + 1;
      } else {
        // `ESC c`, `ESC 7`: um byte; `ESC ( B` (escolha de conjunto de caracteres): dois. Só um byte imprimível é consumido:
        // depois de um ESC, um controle (quebra de linha, outro ESC) segue pelo caminho normal.
        const printable = (at: number) => at < input.length && input.charCodeAt(at) >= 0x20 && input.charCodeAt(at) <= 0x7e;
        const wide = printable(index + 1) && "()*+-./#% ".includes(next);
        if (wide && index + 2 >= input.length) {
          flush();
          return { pieces, state: carry(index) };
        }
        index += 1 + (printable(index + 1) ? 1 : 0) + (wide && printable(index + 2) ? 1 : 0);
      }
    } else {
      index += 1; // controle de texto (sino, backspace, nulo, DEL): descartado
    }
    plainFrom = index;
  }
  append(input.slice(plainFrom));
  flush();
  return { pieces, state: current };
}
