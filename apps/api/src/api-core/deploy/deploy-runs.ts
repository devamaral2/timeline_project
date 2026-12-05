import type { DeployRunReportResult, DeployRunSnapshot } from "@repo/contracts";
import { TIME_ZONE } from "../agent/time";

/**
 * A execucao do pipeline local de deploy como a API a guarda (ADR 0031): uma tarefa de agente `deploy` e o ultimo
 * instantaneo que o pipeline relatou. A identidade da execucao e a que o pipeline deu, e vale por usuario.
 */
export interface DeployRuns {
  /**
   * Relata o instantaneo: a primeira vez da execucao cria a tarefa de deploy com `taskName`; as seguintes substituem o
   * estado e levam a tarefa ao status do pipeline, sem nunca reabrir a que ja terminou. O nome nao muda depois.
   */
  report(input: { userId: string; runId: string; snapshot: DeployRunSnapshot; taskName: string }): Promise<DeployRunReportResult>;

  /** O dono e o ultimo instantaneo da tarefa de deploy, ou `undefined` quando a tarefa nao existe ou nao e de deploy. */
  ofTask(taskId: string): Promise<{ userId: string; snapshot: DeployRunSnapshot } | undefined>;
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
