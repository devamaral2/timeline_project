import type { AgentRunStatus, LocalChatTurnStatus } from "@repo/contracts";
import { requestStatusOf } from "../requests/compat/status-map";

/** O estado de um turno local na execucao (`agent_runs`): o status de cinco valores e a fase, que diz o resto. */
export interface LocalTurnState {
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  phase: LocalChatTurnStatus;
}

const STATES: Readonly<Record<LocalChatTurnStatus, LocalTurnState>> = {
  preparing: { status: "queued", phase: "preparing" },
  running: { status: "running", phase: "running" },
  waiting: { status: "running", phase: "waiting" },
  completed: { status: "succeeded", phase: "completed" },
  failed: { status: "failed", phase: "failed" },
  cancelled: { status: "cancelled", phase: "cancelled" },
  interrupted: { status: "failed", phase: "interrupted" },
};

/** Como o status que o desktop relata fica na execucao. A fase final vai sempre junto: uma execucao fechada em `waiting` leria como aberta. */
export function localTurnStateOf(reported: LocalChatTurnStatus): LocalTurnState {
  return STATES[reported];
}

/**
 * O status que a API guarda de volta, na palavra do desktop (nao a do `RequestDto`, que nao tem `preparing`). A tabela
 * (status, fase) -> palavra e a de `requestStatusOf`, a unica; aqui so entra o que o desktop distingue: o turno na fila e
 * `preparing`, e o que o pedido mostra como `queued` com a execucao ja rodando (`running` na fase `preparing`) e `running`.
 */
export function localTurnStatusOf(run: { status: string; phase: string | null }): LocalChatTurnStatus {
  if (run.status === "queued") return "preparing";
  // O turno local fecha com a fase final (nunca `waiting`): a execucao que acabou acabou.
  if (run.status === "succeeded") return "completed";
  const status = requestStatusOf(run.status as AgentRunStatus, run.phase);
  return status === "queued" ? "running" : status;
}
