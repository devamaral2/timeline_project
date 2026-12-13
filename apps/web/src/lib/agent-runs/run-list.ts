import type { AgentRunStatus } from "@repo/contracts";

const STATUS_NAMES: Record<AgentRunStatus, string> = {
  queued: "Na fila",
  running: "Em andamento",
  succeeded: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
};

export function agentRunStatusName(status: AgentRunStatus): string {
  return STATUS_NAMES[status];
}
