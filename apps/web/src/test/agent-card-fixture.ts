import type { AgentCard } from "@/lib/tasks/agent-card";
import { FAKE_PERSONAL_PROJECT } from "./fake-api/projects";

/** Uma linha de agente da lista de Tarefas: o que o teste não diz fica com o padrão de uma conversa em andamento. */
export function agentCardFixture(overrides: Partial<AgentCard> & { id: string }): AgentCard {
  return {
    actor: "agent",
    kind: "chat",
    status: "running",
    priority: "medium",
    name: overrides.id,
    description: "",
    project: FAKE_PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 0,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...overrides,
  };
}
