/**
 * Fixture do log da etapa de deploy (ADR 0031, ticket #254): as saídas das regras puras do web
 * (`apps/web/src/lib/deploy/deploy-log-model.ts` e `ansi.ts`) para os pedaços de log que cobrem as cores do terminal
 * (tom do tema), os demais escapes, o retorno de carro, o escape e a linha partidos entre pedaços, a hora na primeira
 * linha de cada pedaço e o corte pelo teto. A porta Kotlin do painel do log (ticket #257) é conferida contra ela.
 *
 * A hora sai de `formatTime` do `@repo/timeline` (o fuso da linha do tempo), como em `deployStartedLine`.
 */
import type { DeployStepLogChunk } from "../../../packages/contracts/src/tasks/deploy-report";
import { formatTime } from "../../../packages/timeline/src/format-date";
import { deployLogEmptyMessage, deployLogLines, isDeployLogLive, keepsReadingDeployLog } from "../../../apps/web/src/lib/deploy/deploy-log-model";

const ESC = "\u001b";
const STEP_STATES = ["pending", "running", "passed", "failed", "stopped", "warning", "skipped"] as const;

/** Os pedaços de uma leitura: cada texto chega na hora dada, e o deslocamento avança os bytes UTF-8 dele (um número salta bytes, como o teto). */
function chunks(parts: readonly (readonly [string, string] | number)[]): DeployStepLogChunk[] {
  const out: DeployStepLogChunk[] = [];
  let offset = 0;
  for (const part of parts) {
    if (typeof part === "number") {
      offset += part;
      continue;
    }
    const [receivedAt, text] = part;
    const bytes = new TextEncoder().encode(text).length;
    out.push({ offset, bytes, text, receivedAt: `2026-12-04T${receivedAt}.000Z` });
    offset += bytes;
  }
  return out;
}

const LOGS: Record<string, DeployStepLogChunk[]> = {
  empty: [],
  plain: chunks([["13:01:30", "> vitest run\n3 testes\n"]]),
  // Cada cor do tema, as brilhantes, o esmaecido, o cinza, o preto e as que ficam no padrão.
  colors: chunks([
    [
      "13:01:30",
      `${ESC}[32mverde${ESC}[0m ${ESC}[92mverde claro${ESC}[0m ${ESC}[33mamarelo${ESC}[0m ${ESC}[93mamarelo claro${ESC}[0m\n` +
        `${ESC}[31mvermelho${ESC}[0m ${ESC}[91mvermelho claro${ESC}[0m ${ESC}[2mesmaecido${ESC}[22m normal ${ESC}[90mcinza${ESC}[39m ${ESC}[30mpreto${ESC}[0m\n` +
        `${ESC}[34mazul${ESC}[0m ${ESC}[35mmagenta${ESC}[0m ${ESC}[36mciano${ESC}[0m ${ESC}[37mbranco${ESC}[0m ${ESC}[94mazul claro${ESC}[0m\n`,
    ],
  ]),
  // Código composto, cor de 256 e RGB (consomem os parâmetros), negrito, sublinhado e fundo.
  extended: chunks([
    [
      "13:01:30",
      `${ESC}[1;4;31;47mfalha negrito${ESC}[0m\n${ESC}[38;5;1mvermelho 256${ESC}[0m ${ESC}[38;5;10mverde 256${ESC}[0m ${ESC}[38;5;200mroxo 256${ESC}[0m\n` +
        `${ESC}[38;2;31;2;32mrgb${ESC}[0m ${ESC}[48;5;1;32mfundo e verde${ESC}[0m ${ESC}[41mfundo${ESC}[0m ${ESC}[2m${ESC}[31mcor vence${ESC}[39m esmaecido${ESC}[0m\n`,
    ],
  ]),
  // Escapes que não são cor: apagar linha, cursor, esconder cursor, hiperlink (BEL e ST), título, ESC solto, sino e nulo.
  stripped: chunks([
    [
      "13:01:30",
      `a${ESC}[2Kb${ESC}[1;5Hc${ESC}[?25ld${ESC}[3Je\n` +
        `${ESC}]8;;https://exemplo.com${ESC}\\link${ESC}]8;;${ESC}\\ fim\n${ESC}]0;titulo\u0007texto\n${ESC}ctexto${ESC}(Bmais${ESC}7\na\u0007b\u0008c\u0000d\te\n`,
    ],
  ]),
  // Um ESC antes de controle ou de outro ESC descarta só o ESC: a quebra de linha fica e o escape seguinte se lê inteiro.
  escBeforeControl: chunks([["13:01:30", `a${ESC}\nb\n${ESC}${ESC}[31mx\n${ESC}(\ny\n`]]),
  // Barra de progresso (só o último trecho fica) e fim de linha do Windows.
  carriage: chunks([["13:01:30", "10%\r50%\r100%\nlinha windows\r\nfim\n"]]),
  // O \n final não cria linha vazia; uma linha em branco no meio vale; começar por \n dá uma linha vazia com hora.
  blanks: chunks([
    ["13:01:30", "a\n\nb\n"],
    ["13:02:00", "\nc\n"],
  ]),
  // Dois pedaços: a hora vai na primeira linha de cada um.
  twoChunks: chunks([
    ["13:01:30", "a\nb\n"],
    ["13:05:10", "c\n"],
  ]),
  // A cor continua no pedaço seguinte, como no terminal.
  colorCarries: chunks([
    ["13:01:30", `${ESC}[31mfalhou\n`],
    ["13:01:40", "ainda falha\n"],
  ]),
  // O pipeline cortou uma linha longa: o pedaço seguinte continua a linha e não ganha hora.
  midLine: chunks([
    ["13:01:30", "linha comp"],
    ["13:01:40", "rida\nseguinte\n"],
  ]),
  // Um escape e um OSC partidos entre dois pedaços não deixam resto no texto.
  splitEscape: chunks([
    ["13:01:30", `ok ${ESC}[3`],
    ["13:01:40", `2mverde${ESC}[0m${ESC}]8;;https://exemplo.com`],
    ["13:01:50", `${ESC}\\fim\n`],
  ]),
  // A última linha ainda sem quebra aparece.
  openLine: chunks([["13:01:30", "pronta\nparcial"]]),
  // O teto cortou o meio: a linha de aviso entra sem hora e a cor recomeça no padrão.
  cut: chunks([["13:01:30", `${ESC}[31mfim do começo\n`], 5000, ["13:09:00", "retomada\n"]]),
  // Um corte depois de uma linha parcial fecha a linha; o log que só tem o fim não leva aviso antes do primeiro texto.
  cutAfterOpenLine: chunks([["13:01:30", "sem quebra"], 100, ["13:02:00", "fim"]]),
  onlyTail: chunks([5000, ["13:01:30", "so o fim\n"]]),
  // Acentos e emoji: o deslocamento conta bytes UTF-8, o texto não muda.
  accents: chunks([["13:01:30", "✓ ação concluída 🚀\n"]]),
};

export function deployLogFixtures(): Record<string, unknown> {
  const stepNotes = [null, "", "O unit falhou"];
  return {
    "deploy-log-model": {
      deployLogLines: Object.entries(LOGS).map(([name, input]) => ({ name, args: [input], result: deployLogLines(input, formatTime) })),
      deployLogEmptyMessage: STEP_STATES.flatMap((state) => stepNotes.map((note) => ({ args: [{ state, note }], result: deployLogEmptyMessage({ state, note }) }))),
      isDeployLogLive: STEP_STATES.flatMap((state) => [null, true, false].map((says) => ({ args: [{ state }, says], result: isDeployLogLive({ state }, says) }))),
      keepsReadingDeployLog: STEP_STATES.flatMap((state) =>
        [0, 10, 25].flatMap((logBytes) =>
          [false, true].map((says) => {
            const log = { chunks: [], nextOffset: 10, cut: false, removed: false };
            return { args: [{ state, logBytes }, log, says], result: keepsReadingDeployLog({ state, logBytes }, log, says) };
          }),
        ),
      ),
    },
  };
}
