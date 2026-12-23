import type { AgentStatus } from "@/lib/tasks/agent-card";

/** Os nomes de status de agente (na lista e no detalhe). */
export const agentStatusNames: Record<AgentStatus, string> = {
  awaiting_activation: "Aguardando sua ativação",
  preparing: "Preparando",
  queued: "Na fila",
  running: "Trabalhando",
  waiting: "Esperando",
  completed: "Concluído",
  interrupted: "Interrompido",
  failed: "Falhou",
  cancelled: "Cancelado",
};

/** O nome que um leitor de tela anuncia para o ícone: "Agente, na fila". */
export function agentStatusAccessibleName(status: AgentStatus): string {
  return `Agente, ${agentStatusNames[status].toLowerCase()}`;
}
