import type { DeployRunReportResult, DeployRunSnapshot, DeployStepLogRead } from "@repo/contracts";

/** O tipo da execucao que o pipeline relata (`agent_runs.kind`). */
export const DEPLOY_RUN_KIND = "deploy";

/** O resultado do pedaco: anexou ou ja estava la (`size` e o tamanho atual), buraco (a API ainda tem `size`) ou nada a que anexar. */
export type AppendDeployLogOutcome =
  | { outcome: "ok"; size: number }
  | { outcome: "gap"; size: number }
  | { outcome: "unknown" };

export interface AppendDeployLogInput {
  userId: string;
  /** A identidade da execucao que o pipeline escolheu (`external_key`), nao o id da execucao. */
  runId: string;
  stepId: string;
  offset: number;
  bytes: number;
  text: string;
  receivedAt: Date;
}

/**
 * O relato de deploy do pipeline local (ADR 0031) guardado como execucao `deploy` do `agents.db`: o instantaneo e o
 * `payload` da execucao, o log de cada etapa e um fluxo de `agent_run_logs`. Nada aqui toca o `app.db`.
 */
export interface DeployRunReports {
  /**
   * Relata o instantaneo: a primeira vez da execucao a cria; as seguintes substituem o estado e levam a execucao ao
   * status do pipeline, sem nunca reabrir a que ja terminou. A interrompida e final: o relato dela que nao seja
   * `interrupted` lanca `DeployRunInterruptedError`. O fim com log faltando lanca `DeployLogIncompleteError`.
   * `taskId` do resultado e o id da execucao.
   */
  report(input: { userId: string; runId: string; snapshot: DeployRunSnapshot }): Promise<DeployRunReportResult>;

  /**
   * Anexa o pedaco de log da etapa. A execucao interrompida lanca `DeployRunInterruptedError`, e a que a retencao ja
   * limpou lanca `DeployLogRemovedError`.
   */
  appendLog(input: AppendDeployLogInput): Promise<AppendDeployLogOutcome>;

  /** O ultimo instantaneo da execucao de deploy `id` do dono, ou `undefined` (nao existe, e de outro ou nao e de deploy). */
  detail(userId: string, id: string): Promise<DeployRunSnapshot | undefined>;

  /** O log da etapa a partir de `offset`, ou `undefined` quando a execucao nao e do dono, nao e de deploy ou nao tem a etapa. */
  readLog(userId: string, id: string, stepId: string, offset: number): Promise<DeployStepLogRead | undefined>;
}
