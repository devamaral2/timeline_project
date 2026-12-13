import type { AgentRunDetailDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { getAgentRunRoute } from "./get-agent-run.route";
import type { GetAgentRunUseCase } from "./get-agent-run.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

const waiting: AgentRunDetailDto = {
  id: "r1", kind: "chat-turn", status: "awaiting_user", prompt: "oi", projectId: null, result: null, error: null,
  createdAt: "2026-12-13T12:00:00.000Z", startedAt: "2026-12-13T12:00:01.000Z", finishedAt: null, phase: null, conversationId: "c1",
  threadId: "c1", meta: {}, project: null, tasks: [], artifacts: [],
};

async function read(url: string) {
  const useCase = { execute: async () => waiting } as unknown as GetAgentRunUseCase;
  const app = createFastifyInstance();
  registerApiRoutes(app, [getAgentRunRoute(useCase)], { authInternalServiceKey: KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  const response = await app.inject({ method: "GET", url, headers: session });
  await app.close();
  return JSON.parse(response.body) as AgentRunDetailDto;
}

test("o detalhe da execucao aguardando sai concluido, com a fase waiting, para o cliente publicado", async () => {
  expect(await read("/api/agent-runs/r1")).toMatchObject({ id: "r1", status: "succeeded", phase: "waiting", finishedAt: null });
});

test("o cliente novo, com `acceptStatus=awaiting_user`, le Aguardando resposta", async () => {
  expect(await read("/api/agent-runs/r1?acceptStatus=awaiting_user")).toMatchObject({ id: "r1", status: "awaiting_user", phase: null });
});
