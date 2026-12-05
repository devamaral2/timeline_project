import type { DeployStep, DeployStepLogChunk, DeployStepLogRead } from "@repo/contracts";
import { INITIAL_ANSI_STATE, readAnsi, type DeployLogTone } from "./ansi";

/** Um trecho de uma linha do log, com o tom (a cor do terminal reduzida às cinco do tema). */
export interface DeployLogSegment {
  text: string;
  tone: DeployLogTone;
}

/** De quanto em quanto tempo a tela relê o log da etapa que roda. */
export const DEPLOY_LOG_POLL_MS = 2000;

/** O que a tela diz no lugar do trecho que o teto de tamanho do log cortou. */
export const DEPLOY_LOG_CUT_MARK = "[… trecho cortado pelo limite de tamanho do log …]";

/** O log que a tela já leu de uma etapa: os pedaços, de onde a próxima leitura continua, se o teto cortou algo e se a retenção apagou o texto. */
export interface DeployLogState {
  chunks: readonly DeployStepLogChunk[];
  nextOffset: number;
  cut: boolean;
  removed: boolean;
}

export const EMPTY_DEPLOY_LOG: DeployLogState = { chunks: [], nextOffset: 0, cut: false, removed: false };

/** Junta o que a API devolveu ao que a tela já tem: os pedaços novos entram no fim, o deslocamento avança. */
export function mergeDeployLog(state: DeployLogState, read: DeployStepLogRead): DeployLogState {
  return {
    chunks: read.chunks.length === 0 ? state.chunks : [...state.chunks, ...read.chunks],
    nextOffset: read.nextOffset,
    cut: state.cut || read.cut,
    removed: state.removed || read.removed,
  };
}

/** Uma linha do log na tela: a hora de chegada (só na primeira linha de cada pedaço), os trechos com o tom de cada um e se é o aviso de corte. */
export interface DeployLogLine {
  /** `HH:MM` da chegada do pedaço, na primeira linha dele; `null` nas outras linhas e no aviso de corte. */
  time: string | null;
  segments: readonly DeployLogSegment[];
  /** Presente (e `true`) só na linha do aviso de corte. */
  cut?: true;
}

/**
 * As linhas do log, prontas para a tela, a partir dos pedaços lidos (o Android confere a porta contra a fixture
 * `deploy-log`). `formatTime` recebe o instante de chegada do pedaço (ISO) e devolve a hora que a coluna mostra.
 *
 * - A hora vai na primeira linha de cada pedaço; um pedaço que começa no meio de uma linha (o pipeline cortou uma linha
 *   longa) continua essa linha e não ganha hora própria.
 * - O terminal vale pelo log inteiro: a cor de um pedaço continua no seguinte, e um escape partido entre dois pedaços se
 *   lê inteiro. O retorno de carro (barra de progresso) deixa só o último trecho da linha. O `\n` final não cria linha vazia.
 * - Onde o deslocamento salta (o teto cortou o meio) entra uma linha de aviso (`cut`), e o terminal recomeça no padrão.
 */
export function deployLogLines(chunks: readonly DeployStepLogChunk[], formatTime: (instant: string) => string): DeployLogLine[] {
  const lines: DeployLogLine[] = [];
  let open: { time: string | null; segments: DeployLogSegment[] } | null = null;
  let ansi = INITIAL_ANSI_STATE;
  let end = 0;
  // Já passou algum pedaço (mesmo que só de escapes, sem linha visível): só então um salto do deslocamento é corte.
  let seen = false;

  for (const chunk of chunks) {
    if (chunk.offset > end && seen) {
      if (open) lines.push(open);
      open = null;
      lines.push({ time: null, cut: true, segments: [{ text: DEPLOY_LOG_CUT_MARK, tone: "dim" }] });
      ansi = INITIAL_ANSI_STATE;
    }
    seen = true;
    end = chunk.offset + chunk.bytes;
    let time: string | null = open ? null : formatTime(chunk.receivedAt);
    const read = readAnsi(ansi, chunk.text);
    ansi = read.state;
    for (const piece of read.pieces) {
      if (piece.kind === "return") {
        if (open) open.segments = [];
        continue;
      }
      open ??= { time, segments: [] };
      time = null;
      if (piece.kind === "newline") {
        lines.push(open);
        open = null;
        continue;
      }
      const last = open.segments[open.segments.length - 1];
      if (last?.tone === piece.tone) open.segments[open.segments.length - 1] = { text: last.text + piece.text, tone: piece.tone };
      else open.segments.push({ text: piece.text, tone: piece.tone });
    }
  }
  if (open && open.segments.length > 0) lines.push(open);
  return lines;
}

/**
 * O que o corpo do log diz quando não há texto, pelo estado da etapa: na fila, pulada (com a nota do pipeline), rodando
 * sem saída ainda ou terminada sem log (as duas dizem "Sem log ainda.").
 */
export function deployLogEmptyMessage(step: Pick<DeployStep, "state" | "note">): string {
  switch (step.state) {
    case "pending":
      return "Sem log ainda. A etapa começa quando a anterior terminar.";
    case "skipped":
      return step.note || "Etapa pulada.";
    default:
      return "Sem log ainda.";
  }
}

/** "Ao vivo": só enquanto a etapa roda e a última leitura do log (`null` antes da primeira) não disse que ela parou. */
export function isDeployLogLive(step: Pick<DeployStep, "state">, readSaysRunning: boolean | null): boolean {
  return step.state === "running" && readSaysRunning !== false;
}

/**
 * A tela segue lendo o log da etapa enquanto ela roda (pelo instantâneo ou pela última leitura) e, depois que ela
 * termina, até ter lido o que o instantâneo declara em `logBytes`: o fim do log pode chegar depois do estado. Com o
 * texto removido pela retenção não há mais o que ler.
 */
export function keepsReadingDeployLog(step: Pick<DeployStep, "state" | "logBytes">, state: DeployLogState, readSaysRunning: boolean): boolean {
  if (state.removed) return false;
  return step.state === "running" || readSaysRunning || state.nextOffset < step.logBytes;
}
