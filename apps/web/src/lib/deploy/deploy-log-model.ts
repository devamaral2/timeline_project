import type { DeployStep, DeployStepLogChunk, DeployStepLogRead } from "@repo/contracts";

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

/**
 * O texto do log: os pedaços em sequência, e, onde o deslocamento salta (o teto cortou o meio), o aviso do corte em
 * linha própria.
 */
export function deployLogText(chunks: readonly DeployStepLogChunk[]): string {
  let text = "";
  let end = 0;
  for (const chunk of chunks) {
    if (chunk.offset > end && text !== "") text += `${text.endsWith("\n") ? "" : "\n"}${DEPLOY_LOG_CUT_MARK}\n`;
    text += chunk.text;
    end = chunk.offset + chunk.bytes;
  }
  return text;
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
