import { expect, test } from "vitest";
import type { AgentRunRecord, AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setAgentRunSituationRoute } from "./set-agent-run-situation.route";
import { SetAgentRunSituationUseCase } from "./set-agent-run-situation.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

const record = (id: string, overrides: Partial<AgentRunRecord> = {}): AgentRunRecord => ({
  id, userId: "auth-user-1", kind: "general-agent", status: "succeeded", prompt: "pinte a sala", projectId: null, result: null,
  error: null, createdAt: new Date("2026-12-11T12:00:00Z"), startedAt: null, finishedAt: null, phase: null, conversationId: null, threadId: "t1",
  meta: {}, ...overrides,
});

/** So o que a rota usa do runtime: as execucoes na memoria, de cada dono. */
function setup(runs: AgentRunRecord[]) {
  const stored = new Map(runs.map((run) => [run.id, run]));
  const writes: { userId: string; threadId: string; situation: unknown }[] = [];
  const runtime = {
    getRun: async (userId: string, id: string) => (stored.get(id)?.userId === userId ? stored.get(id) : undefined),
  } as unknown as AgentRuntimeClient;
  const threads = {
    writeSituation: async (userId: string, threadId: string, situation: unknown) => {
      writes.push({ userId, threadId, situation });
      return { situation } as never;
    },
  };
  const app = createFastifyInstance();
  registerApiRoutes(app, [setAgentRunSituationRoute(new SetAgentRunSituationUseCase(runtime, threads))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return Object.assign(app, { writes });
}

async function put(app: ReturnType<typeof setup>, runId: string, body: unknown) {
  const response = await app.inject({ method: "PUT", url: `/api/agent-runs/${runId}/situation`, headers: session, payload: body as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("PUT /api/agent-runs/:runId/situation grava a situacao na thread da execucao e devolve a execucao com a escolha antiga", async () => {
  const app = setup([record("r1", { threadId: "thread-1", meta: { title: "Tinta" } })]);

  const first = await put(app, "r1", { situation: "reviewed" });
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ id: "r1", threadId: "thread-1", status: "succeeded", meta: { title: "Tinta", situation: "reviewed" } });

  const second = await put(app, "r1", { situation: "bookmarked" });
  expect(second.body).toMatchObject({ id: "r1", meta: { title: "Tinta", situation: "bookmarked" } });
  await put(app, "r1", { situation: "to_review" });
  // Revisada limpa a situacao, Guardada reserva e Para revisar espera revisao: o que a execucao em si nao guarda mais.
  expect(app.writes.map((write) => [write.threadId, write.situation])).toEqual([["thread-1", null], ["thread-1", "reserved"], ["thread-1", "awaiting_review"]]);
  await app.close();
});

test("a execucao aguardando resposta aceita a decisao (a thread decide, o agente nao trabalha) e sai na forma que o cliente le", async () => {
  const app = setup([record("r1", { threadId: "thread-1", status: "awaiting_user" })]);

  const legacy = await put(app, "r1", { situation: "to_review" });
  expect(legacy.status).toBe(200);
  expect(legacy.body).toMatchObject({ id: "r1", status: "succeeded", phase: "waiting", meta: { situation: "to_review" } });

  const response = await app.inject({
    method: "PUT", url: "/api/agent-runs/r1/situation?acceptStatus=awaiting_user", headers: session, payload: { situation: "bookmarked" },
  });
  expect(JSON.parse(response.body)).toMatchObject({ id: "r1", status: "awaiting_user", meta: { situation: "bookmarked" } });
  expect(app.writes.map((write) => write.situation)).toEqual(["awaiting_review", "reserved"]);
  await app.close();
});

test("corpo invalido e 400, execucao ausente e de outro usuario sao 404 e execucao ainda aberta e 409", async () => {
  const app = setup([
    record("r1"),
    record("other", { userId: "auth-user-2" }),
    record("open", { status: "running" }),
    record("queued", { status: "queued" }),
  ]);

  expect((await put(app, "r1", { situation: "archived" })).status).toBe(400);
  expect((await put(app, "r1", { situation: "reviewed", expectedRevision: 1 })).status).toBe(400);
  expect((await put(app, "r1", {})).status).toBe(400);
  expect((await put(app, "missing", { situation: "reviewed" })).status).toBe(404);
  expect((await put(app, "other", { situation: "reviewed" })).status).toBe(404);
  expect((await put(app, "open", { situation: "reviewed" })).status).toBe(409);
  expect((await put(app, "queued", { situation: "reviewed" })).status).toBe(409);
  await app.close();
});
