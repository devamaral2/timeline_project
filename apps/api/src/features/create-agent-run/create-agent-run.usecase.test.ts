import { ProjectNotFoundError } from "@repo/domain";
import { describe, expect, test, vi } from "vitest";
import type { AgentConversationRecord, AgentRunRecord, AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { NotFoundError } from "../../common/http-errors";
import { CreateAgentRunUseCase } from "./create-agent-run.usecase";

const actor = { userId: "u1" };
const record = (overrides: Partial<AgentRunRecord> = {}): AgentRunRecord => ({
  id: "run-1", userId: "u1", kind: "general-agent", status: "queued", prompt: "oi", projectId: null, result: null, error: null,
  createdAt: new Date("2026-12-11T12:00:00Z"), startedAt: null, finishedAt: null, phase: null, conversationId: null, threadId: "t1", meta: {}, ...overrides,
});

function build(conversation?: AgentConversationRecord, ownProject = true) {
  const runtime = {
    createRun: vi.fn(async () => record()),
    createTurn: vi.fn(async (request: { conversationId: string }) => record({ id: "turn-1", conversationId: request.conversationId, projectId: conversation?.projectId ?? null })),
    getConversation: vi.fn(async () => conversation),
  };
  const projects = { find: vi.fn(async () => (ownProject ? ({ id: "p1" } as never) : undefined)) };
  return { runtime, projects, useCase: new CreateAgentRunUseCase(runtime as unknown as AgentRuntimeClient, projects, async () => ({ credential: "own" })) };
}

describe("abrir uma execucao", () => {
  test("sem conversa, o caminho e o de sempre: uma execucao solta, e a chave de idempotencia nao entra", async () => {
    const { useCase, runtime } = build();

    await useCase.execute({ prompt: "oi" }, actor, { idempotencyKey: "k1" });

    expect(runtime.createRun).toHaveBeenCalledWith({ userId: "u1", prompt: "oi", projectId: undefined, usage: { credential: "own" } });
    expect(runtime.createTurn).not.toHaveBeenCalled();
    expect(runtime.getConversation).not.toHaveBeenCalled();
  });

  test("com conversa, entra como o proximo turno dela, com a chave do cliente como identidade do turno", async () => {
    const { useCase, runtime } = build({ id: "c1", kind: "chat", projectId: "p1", meta: {} });

    const dto = await useCase.execute({ prompt: "e agora?", conversationId: "c1" }, actor, { idempotencyKey: "k1" });

    expect(runtime.createTurn).toHaveBeenCalledWith({ userId: "u1", conversationId: "c1", prompt: "e agora?", idempotencyKey: "k1", usage: { credential: "own" } });
    expect(runtime.createRun).not.toHaveBeenCalled();
    expect(dto).toMatchObject({ id: "turn-1", conversationId: "c1", projectId: "p1" });
  });

  test("a conversa que nao existe, a de outro usuario e a local sao 404 iguais", async () => {
    await expect(build().useCase.execute({ prompt: "x", conversationId: "c9" }, actor, {})).rejects.toBeInstanceOf(NotFoundError);
    await expect(build({ id: "c1", kind: "local", projectId: null, meta: {} }).useCase.execute({ prompt: "x", conversationId: "c1" }, actor, {})).rejects.toBeInstanceOf(NotFoundError);
  });

  test("a conversa que some entre a conferencia e a gravacao tambem e 404", async () => {
    const { useCase, runtime } = build({ id: "c1", kind: "chat", projectId: null, meta: {} });
    runtime.createTurn.mockResolvedValueOnce(undefined as never);

    await expect(useCase.execute({ prompt: "x", conversationId: "c1" }, actor, {})).rejects.toBeInstanceOf(NotFoundError);
  });

  test("o projeto do corpo precisa ser o da conversa: outro e 400, e o mesmo passa", async () => {
    const mismatch = build({ id: "c1", kind: "chat", projectId: "p1", meta: {} });
    await expect(mismatch.useCase.execute({ prompt: "x", conversationId: "c1", projectId: "p2" }, actor, {})).rejects.toBeInstanceOf(InvalidInputError);
    expect(mismatch.runtime.createTurn).not.toHaveBeenCalled();

    const loose = build({ id: "c2", kind: "chat", projectId: null, meta: {} });
    await expect(loose.useCase.execute({ prompt: "x", conversationId: "c2", projectId: "p1" }, actor, {})).rejects.toBeInstanceOf(InvalidInputError);

    const same = build({ id: "c1", kind: "chat", projectId: "p1", meta: {} });
    await same.useCase.execute({ prompt: "x", conversationId: "c1", projectId: "p1" }, actor, {});
    expect(same.runtime.createTurn).toHaveBeenCalledOnce();
  });

  test("o projeto que nao e do usuario segue 404, com ou sem conversa", async () => {
    await expect(build(undefined, false).useCase.execute({ prompt: "x", projectId: "p1" }, actor, {})).rejects.toBeInstanceOf(ProjectNotFoundError);
  });
});
