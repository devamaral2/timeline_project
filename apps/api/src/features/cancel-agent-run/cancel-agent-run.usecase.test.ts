import { describe, expect, test, vi } from "vitest";
import type { AgentRunRecord, AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { AWAITING_USER_CANCEL_CONFLICT, CancelAgentRunUseCase } from "./cancel-agent-run.usecase";

const actor = { userId: "u1" };

const record = (overrides: Partial<AgentRunRecord> = {}): AgentRunRecord => ({
  id: "run-1", userId: "u1", kind: "chat-turn", status: "running", prompt: "oi", projectId: null, result: null, error: null,
  createdAt: new Date(0), startedAt: null, finishedAt: null, phase: null, conversationId: "c1", threadId: "c1", meta: {}, ...overrides,
});

function build(run: AgentRunRecord | undefined) {
  const cancelRun = vi.fn(async () => ({ outcome: "requested" as const, maxLatencyMs: 2000 }));
  const runtime = { getRun: vi.fn(async () => run), cancelRun } as unknown as AgentRuntimeClient;
  return { useCase: new CancelAgentRunUseCase(runtime, { execute: vi.fn(async () => false) }), cancelRun };
}

describe("cancelar uma execucao", () => {
  test("a que roda pede o cancelamento ao worker", async () => {
    const { useCase, cancelRun } = build(record());

    expect(await useCase.execute("run-1", actor)).toEqual({ outcome: "requested", maxLatencyMs: 2000 });
    expect(cancelRun).toHaveBeenCalledWith("u1", "run-1");
  });

  test("a que aguarda a resposta da pessoa nao se cancela como fila ou rodando: 409, sem tocar no worker", async () => {
    const { useCase, cancelRun } = build(record({ status: "awaiting_user" }));

    await expect(useCase.execute("run-1", actor)).rejects.toThrow(AWAITING_USER_CANCEL_CONFLICT);
    expect(cancelRun).not.toHaveBeenCalled();
  });
});
