import type { AgentRunStatus } from "@repo/contracts";
import { runStatusView } from "./run-status";

/** O nome curto do status da execução; o longo e o ícone saem de `runStatusView`. */
export function agentRunStatusName(status: AgentRunStatus): string {
  return runStatusView(status).name;
}
