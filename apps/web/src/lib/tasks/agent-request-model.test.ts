import { describe, expect, it } from "vitest";
import type { TaskCardDto } from "@repo/contracts";
import { agentCardFixture } from "@/test/agent-card-fixture";
import { taskFixture } from "@/test/fake-api/tasks";
import type { AgentCard, AgentStatus } from "./agent-card";
import { hasOpenAgentTask } from "./agent-request-model";

function agentCard(status: AgentStatus): AgentCard {
  return agentCardFixture({ id: `agent-${status}`, kind: "chat", status });
}

describe("hasOpenAgentTask", () => {
  it.each(["queued", "running", "waiting"] as const)("uma conversa em %s deixa a lista aberta", (status) => {
    expect(hasOpenAgentTask([agentCard(status)])).toBe(true);
  });

  it.each(["completed", "interrupted", "failed", "cancelled"] as const)("uma conversa em %s não conta", (status) => {
    expect(hasOpenAgentTask([agentCard(status)])).toBe(false);
  });

  it.each(["preparing", "queued"] as const)("a tarefa agendada que aguarda o horário (%s) não está em andamento", (status) => {
    expect(hasOpenAgentTask([agentCardFixture({ id: "rotina", kind: "cron", status })])).toBe(false);
  });

  it("a tarefa agendada em execução está em andamento", () => {
    expect(hasOpenAgentTask([agentCardFixture({ id: "rotina", kind: "cron", status: "running" })])).toBe(true);
  });

  it("tarefa de pessoa nunca conta, mesmo com status que o agente também usa", () => {
    const person = taskFixture({ id: "luz", actor: "human", status: "doing" }) as TaskCardDto;
    expect(hasOpenAgentTask([person])).toBe(false);
  });

  it("uma lista sem nenhuma tarefa de agente não está aberta", () => {
    expect(hasOpenAgentTask([])).toBe(false);
  });

  it("basta uma tarefa de agente em aberto no meio de muitos fechados", () => {
    expect(hasOpenAgentTask([agentCard("completed"), taskFixture({ id: "luz", status: "todo" }) as TaskCardDto, agentCard("running")])).toBe(true);
  });
});
