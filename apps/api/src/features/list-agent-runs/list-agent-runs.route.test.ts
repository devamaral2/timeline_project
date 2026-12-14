import type { AgentRunDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { listAgentRunsRoute } from "./list-agent-runs.route";
import type { ListAgentRunsUseCase } from "./list-agent-runs.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

const run = (id: string, status: AgentRunDto["status"]): AgentRunDto => ({
  id, kind: "chat-turn", status, prompt: "oi", projectId: null, result: null, error: null, createdAt: "2026-12-13T12:00:00.000Z",
  startedAt: null, finishedAt: null, phase: null, conversationId: null, threadId: "t1", meta: {},
});

async function list(url: string) {
  const useCase = { execute: async () => [run("r1", "awaiting_user"), run("r2", "running")] } as unknown as ListAgentRunsUseCase;
  const app = createFastifyInstance();
  registerApiRoutes(app, [listAgentRunsRoute(useCase)], { authInternalServiceKey: KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  const response = await app.inject({ method: "GET", url, headers: session });
  await app.close();
  return JSON.parse(response.body) as AgentRunDto[];
}

test("o cliente publicado, sem aviso, le a execucao aguardando como concluida com a fase waiting", async () => {
  const runs = await list("/api/agent-runs");

  expect(runs.map((item) => [item.id, item.status, item.phase])).toEqual([["r1", "succeeded", "waiting"], ["r2", "running", null]]);
});

test("o cliente novo, com `acceptStatus=awaiting_user`, le o status como ele e", async () => {
  const runs = await list("/api/agent-runs?acceptStatus=awaiting_user");

  expect(runs.map((item) => [item.id, item.status, item.phase])).toEqual([["r1", "awaiting_user", null], ["r2", "running", null]]);
});
