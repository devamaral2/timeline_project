import type { DeployRunReportResult, DeployRunSnapshot, DeployStepLogRead } from "@repo/contracts";
import { TIME_ZONE } from "../agent/time";

/**
 * A execucao do pipeline local de deploy como a API a guarda (ADR 0031): uma tarefa de agente `deploy` e o ultimo
 * instantaneo que o pipeline relatou. A identidade da execucao e a que o pipeline deu, e vale por usuario.
 */
export interface DeployRuns {
  /**
   * Relata o instantaneo: a primeira vez da execucao cria a tarefa de deploy com `taskName`; as seguintes substituem o
   * estado e levam a tarefa ao status do pipeline, sem nunca reabrir a que ja terminou. O nome nao muda depois.
   * A execucao interrompida e final: o relato dela que nao seja `interrupted` lanca `DeployRunInterruptedError`.
   */
  report(input: { userId: string; runId: string; snapshot: DeployRunSnapshot; taskName: string }): Promise<DeployRunReportResult>;

  /** O dono e o ultimo instantaneo da tarefa de deploy, ou `undefined` quando a tarefa nao existe ou nao e de deploy. */
  ofTask(taskId: string): Promise<{ userId: string; snapshot: DeployRunSnapshot } | undefined>;

  /**
   * Anexa o pedaco do log da etapa. So anexa quando `offset` e o que a API ja tem (`size`); um pedaco que ja esta la
   * (`offset` menor) e ignorado, e um buraco (`offset` maior) nao anexa nada. Nos dois casos `size` e o tamanho atual.
   * `unknown` quando a execucao (deste dono) ou a etapa nao existem; `interrupted` quando a execucao ja foi dada como
   * interrompida (final: nada e anexado), `removed` quando a retencao ja apagou o texto desta execucao (nada novo e
   * guardado). `offset` e `bytes` contam bytes do ARQUIVO de log; `text` ja saiu do
   * computador sem os segredos.
   */
  appendLog(input: {
    userId: string;
    runId: string;
    stepId: string;
    offset: number;
    bytes: number;
    text: string;
    receivedAt: Date;
  }): Promise<{ outcome: "appended" | "duplicate" | "gap"; size: number } | { outcome: "unknown" } | { outcome: "interrupted" } | { outcome: "removed" }>;

  /**
   * Os pedacos do log da etapa que comecam em `offset` ou depois. O dono e o da tarefa; `log` e `undefined` quando a
   * etapa nao esta no instantaneo. `undefined` quando a tarefa nao existe ou nao e de deploy.
   */
  readLog(input: { taskId: string; stepId: string; offset: number }): Promise<{ userId: string; log: DeployStepLogRead | undefined } | undefined>;

  /**
   * Fecha as execucoes `running` sem relato desde `silentSince` (o ultimo relato e o `updated_at` da execucao): a tarefa
   * passa a `interrupted` e o instantaneo guardado e reescrito (`interruptedSnapshot`). O fim da execucao e o do ultimo
   * relato. Devolve quantas fechou.
   */
  interruptStale(silentSince: Date): Promise<number>;

  /**
   * Apaga o texto dos logs das execucoes que terminaram ate `finishedBefore` e marca a execucao como "log removido".
   * A tarefa, o instantaneo, as etapas e os tempos ficam. Devolve quantas execucoes limpou.
   */
  removeExpiredLogs(finishedBefore: Date): Promise<number>;
}

/** Os tetos de log guardado (ADR 0031): por etapa e por execucao. Passou, guarda o comeco e o fim e marca o corte. */
export interface DeployLogCaps {
  /** Texto guardado por etapa. */
  stepBytes: number;
  /** Texto guardado por execucao, somando as etapas. */
  runBytes: number;
  /** O comeco que nunca e apagado: os primeiros pedacos ate esta soma. */
  headBytes: number;
  /** O minimo que uma etapa guarda mesmo com a execucao no teto: comeco mais o ultimo pedaco. */
  floorBytes: number;
}

export const DEPLOY_LOG_CAPS: DeployLogCaps = {
  stepBytes: 1024 * 1024,
  runBytes: 8 * 1024 * 1024,
  headBytes: 64 * 1024,
  floorBytes: 128 * 1024,
};

/** O instantaneo final declara mais log (`logBytes`) do que a API recebeu: o relator manda o que falta e repete. */
export class DeployLogIncompleteError extends Error {
  constructor(message = "O log da etapa ainda nao chegou inteiro") {
    super(message);
    this.name = "DeployLogIncompleteError";
  }
}

/**
 * O pedaco de log de uma execucao cujo texto a retencao (30 dias) ja apagou: nada novo e guardado. Vira 410, como a
 * execucao interrompida: e definitivo, o relator para de relatar.
 */
export class DeployLogRemovedError extends Error {
  constructor(message = "O log desta execucao ja foi removido pela retencao e nao recebe mais texto") {
    super(message);
    this.name = "DeployLogRemovedError";
  }
}

/** A identidade da execucao que o pipeline gera: o que cabe num caminho de URL, sem barra. */
export const DEPLOY_RUN_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** "Deploy braid DD/MM/YYYY HH:MM:SS": o inicio da execucao no fuso das tarefas. */
export function deployTaskName(startedAt: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(startedAt);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((candidate) => candidate.type === type)?.value ?? "00";
  return `Deploy braid ${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}:${part("second")}`;
}
