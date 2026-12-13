import type { AgentRunStatus } from "./agent-run.dto";

export const AGENT_RUN_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const satisfies readonly AgentRunStatus[];

/** A execucao nao muda mais de estado. */
export function isFinishedAgentRun(status: AgentRunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

/** A execucao ainda anda: espera na fila ou roda. */
export function isOpenAgentRun(status: AgentRunStatus): boolean {
  return status === "queued" || status === "running";
}

/** O tipo da atualizacao que fecha a execucao: o stream termina depois dela. */
export const AGENT_RUN_FINISHED_UPDATE = "run.finished";

/** O tipo de execucao que o `POST /api/agent-runs` cria: o agente geral. */
export const DEFAULT_AGENT_RUN_KIND = "general-agent";
