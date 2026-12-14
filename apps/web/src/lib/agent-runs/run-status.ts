import type { AgentRunStatus } from "@repo/contracts";

/** O desenho de dentro do ícone quadrado do status. */
export type RunStatusIconKind = "dot" | "ring" | "pulse" | "dots" | "tick" | "alert" | "cross";

/** A cor do status: `warning` é o âmbar (`--warning`). */
export type RunStatusTone = "muted" | "accent" | "warning" | "success" | "danger";

export interface RunStatusView {
  /** O nome curto: a linha da lista, a faixa Em andamento e a linha acima do título. */
  name: string;
  /** O nome por extenso: a linha Status das Informações. Igual ao curto quando não há um mais longo. */
  longName: string;
  icon: RunStatusIconKind;
  tone: RunStatusTone;
}

const VIEWS: Record<AgentRunStatus, RunStatusView> = {
  queued: { name: "Na fila", longName: "Na fila", icon: "dot", tone: "muted" },
  running: { name: "Em andamento", longName: "Em andamento", icon: "pulse", tone: "accent" },
  // Aguardando resposta (ADR 0046): o agente parou numa pergunta. É status, não fase nem situação, e não se chama
  // "Esperando" (o status das tarefas de agente) nem "Aguardando revisão" (a situação, que é decisão da pessoa).
  awaiting_user: { name: "Aguardando resposta", longName: "Aguardando resposta do usuário", icon: "dots", tone: "warning" },
  succeeded: { name: "Concluída", longName: "Concluída", icon: "tick", tone: "success" },
  failed: { name: "Falhou", longName: "Falhou", icon: "alert", tone: "danger" },
  cancelled: { name: "Cancelada", longName: "Cancelada", icon: "cross", tone: "muted" },
};

/**
 * Como o status de uma execução aparece (nome, ícone e tom), numa regra só para a lista, o detalhe da thread e o detalhe da
 * execução. O Android copia esta tabela (`AgentRunStatus`) e confere a cópia contra `agent-runs-model`.
 * A fase só muda o desenho: a fila que espera um serviço de fora (`awaiting_transcription`) mostra o aro.
 */
export function runStatusView(status: AgentRunStatus, phase?: string | null): RunStatusView {
  const view = VIEWS[status];
  return status === "queued" && phase === "awaiting_transcription" ? { ...view, icon: "ring" } : view;
}
