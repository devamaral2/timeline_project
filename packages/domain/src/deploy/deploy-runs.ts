import { TIME_ZONE } from "../time-zone";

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
