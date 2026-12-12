import type { LocalChatTurnStatus } from "@repo/contracts";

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
 * O status que a API guarda de volta, na palavra do desktop (nao a do `RequestDto`, que nao tem `preparing`). Sem fase, vale
 * o do status; `failed` com a fase `interrupted` e o turno interrompido (o que a varredura do worker grava).
 */
export function localTurnStatusOf(run: { status: string; phase: string | null }): LocalChatTurnStatus {
  switch (run.status) {
    case "queued":
      return "preparing";
    case "running":
      return run.phase === "waiting" ? "waiting" : "running";
    case "succeeded":
      return "completed";
    case "cancelled":
      return "cancelled";
    default:
      return run.phase === "interrupted" ? "interrupted" : "failed";
  }
}
