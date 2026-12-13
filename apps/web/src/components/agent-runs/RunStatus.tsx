import type { AgentRunStatus } from "@repo/contracts";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import styles from "./agent-runs.module.css";

/** O status da execução: um ponto na cor do estado e o nome por extenso. */
export function RunStatus({ status }: { status: AgentRunStatus }) {
  return <span className={styles.status} data-status={status}>{agentRunStatusName(status)}</span>;
}
