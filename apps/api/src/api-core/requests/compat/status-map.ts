import type { AgentRunStatus, RequestStatus } from "@repo/contracts";

/**
 * A tabela (status da execucao, fase) -> palavra que web, Android, desktop e MCP leem em `RequestDto.status`. E o unico
 * lugar que a conhece (D1 e D7 do plano da #352): a execucao so tem cinco estados e os mais finos saem da fase, um texto
 * livre que quem a conduz escreve.
 *
 * - `queued` fica `queued`, qualquer que seja a fase.
 * - `running` olha a fase: `waiting` e `awaiting_transcription` esperam (`waiting`); `preparing` ainda nao comecou
 *   (`queued`, porque `RequestStatus` nao tem `preparing`); as fases que o desktop relata do turno local
 *   (`completed|failed|cancelled|interrupted`), antes de a execucao ser fechada, valem como vieram; qualquer outra fase
 *   (`routing`...) e trabalho em curso (`running`).
 * - `succeeded` e `completed`, salvo a fase `waiting`: a execucao acabou perguntando algo e o pedido segue aberto, a
 *   espera da resposta da pessoa.
 * - `failed` e `failed`, salvo a fase `interrupted` (o trabalho parou no meio, `interrupted`).
 * - `awaiting_user` (Aguardando resposta, ADR 0046) e sempre `waiting`: `RequestDto` nao conhece o status novo, e o pedido
 *   segue aberto na espera da pessoa.
 * - `cancelled` e sempre `cancelled`.
 */
const RUNNING_PHASES: Readonly<Record<string, RequestStatus>> = {
  preparing: "queued",
  waiting: "waiting",
  awaiting_transcription: "waiting",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "interrupted",
};

export function requestStatusOf(status: AgentRunStatus, phase: string | null): RequestStatus {
  switch (status) {
    case "queued":
      return "queued";
    case "running":
      return (phase !== null && Object.hasOwn(RUNNING_PHASES, phase) ? RUNNING_PHASES[phase] : undefined) ?? "running";
    case "awaiting_user":
      // Aguardando resposta (ADR 0046): o pedido segue aberto, na espera da pessoa, como a execucao concluida com a fase `waiting`.
      return "waiting";
    case "succeeded":
      return phase === "waiting" ? "waiting" : "completed";
    case "failed":
      return phase === "interrupted" ? "interrupted" : "failed";
    case "cancelled":
      return "cancelled";
  }
}

/** O pedido ainda anda ou espera a pessoa. */
export function isOpenRequestStatus(status: RequestStatus): boolean {
  return status === "queued" || status === "running" || status === "waiting";
}

export function isFinalRequestStatus(status: RequestStatus): boolean {
  return !isOpenRequestStatus(status);
}
