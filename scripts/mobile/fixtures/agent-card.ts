import { PERSONAL_PROJECT } from "./project";

/**
 * A linha de agente da lista de Tarefas (`AgentCard` do web): a conversa ou a tarefa agendada. Tem o desenho do cartão de
 * tarefa, mas não é um `TaskCardDto`, então o schema do contrato não a valida: o trabalho de agente não é tarefa de `app.db`.
 */
export function agentCard(input: Record<string, unknown> & { id: string; name: string }) {
  return {
    actor: "agent" as const,
    kind: "chat" as const,
    priority: "medium",
    description: "",
    project: PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...input,
  };
}
