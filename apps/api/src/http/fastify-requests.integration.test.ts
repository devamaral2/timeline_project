import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { as } from "../testing/auth-badges";

/**
 * As operacoes dos pedidos no Fastify em coexistencia, com o comportamento que
 * os clientes ja conhecem: 202 para abrir, 200 para acompanhar e cancelar, 404
 * para o que nao existe neste ambiente e 400 para corpo invalido. A criacao e do `agents.db` (S22b); nao ha worker de
 * agentes aqui, entao o turno fica na fila para ser observado.
 */

const ORIGIN = "https://app.example.com";
let ctx: SqliteTestContext;
let app: ApiTestApp;
let agentsDir: string;
let agentsPath: string;

const session = (userId: string): Record<string, string> => ({
  ...as(userId, { sessionId: `session-${userId}` }),
});

const newUser = () => `requests-user-${randomUUID()}`;

interface Response {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

async function call(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: unknown; raw?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined) headers["content-type"] ??= "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, text, json };
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  agentsDir = mkdtempSync(join(tmpdir(), "fastify-requests-"));
  agentsPath = join(agentsDir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    API_HOST: "0.0.0.0",
  }, { agentsDatabasePath: agentsPath });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(agentsDir, { recursive: true, force: true });
});

describe("pedidos pelo Fastify", () => {
  test("o pedido em texto responde 202 e aparece na listagem e no detalhe do usuario", async () => {
    const user = newUser();
    const headers = session(user);

    const started = await call("POST", "/api/requests", {
      headers,
      body: { userId: user, text: "o que tenho amanhã?", context: { screen: "agenda" } },
    });
    expect(started.status).toBe(202);
    const requestId = (started.json as { requestId: string }).requestId;
    expect(requestId).toEqual(expect.any(String));

    const list = await call("GET", "/api/requests", { headers });
    expect(list.status).toBe(200);
    expect(list.json).toEqual([expect.objectContaining({ id: requestId, route: "steps" })]);

    const detail = await call("GET", `/api/requests/${requestId}`, { headers });
    expect(detail.status).toBe(200);
    expect(detail.json).toMatchObject({ id: requestId, route: "steps", status: "queued" });

    // Pedido de outra pessoa recebe o mesmo 404 de um id que nao existe.
    const other = await call("GET", `/api/requests/${requestId}`, { headers: session(newUser()) });
    expect(other.status).toBe(404);
    expect(other.json).toEqual({ error: "Request not found" });
  });

  test("a edicao e a voz tambem respondem 202, e o limite invalido e 400", async () => {
    const user = newUser();
    const headers = session(user);

    const edit = await call("POST", "/api/requests/edit", {
      headers,
      body: { userId: user, text: "mude para 19h", entityType: "task", entityId: "01H0TASK" },
    });
    expect(edit.status).toBe(202);
    expect(edit.json).toEqual({ requestId: expect.any(String) });

    const voice = await call("POST", "/api/requests/voice", {
      headers,
      body: { transcript: "comecei a estudar", clientMessageId: "v1" },
    });
    expect(voice.status).toBe(202);
    expect(voice.json).toEqual({ requestId: expect.any(String) });

    expect((await call("GET", "/api/requests?limit=0", { headers })).status).toBe(400);
    expect((await call("POST", "/api/requests", { headers, body: { userId: user, text: "   " } })).status).toBe(400);
    expect((await call("POST", "/api/requests", { headers, body: { userId: newUser(), text: "oi" } })).status).toBe(403);
  });

  test("cancelar um pedido ainda na fila responde 200 com o pedido interrompido", async () => {
    const user = newUser();
    const headers = session(user);
    const started = await call("POST", "/api/requests", { headers, body: { userId: user, text: "almocei arroz" } });
    const requestId = (started.json as { requestId: string }).requestId;

    const cancelled = await call("POST", `/api/requests/${requestId}/cancel`, { headers });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ id: requestId, status: "cancelled" });

    const missing = await call("POST", "/api/requests/01ARZ3NDEKTSV4RRFFQ69G5FAV/cancel", { headers });
    expect(missing.status).toBe(404);
    expect(missing.json).toEqual({ error: "Request not found" });
  });

  test("o cancelamento diz ao auth, na resposta, qual execucao parou (ADR 0087)", async () => {
    const user = newUser();
    const headers = session(user);
    const open = async (text: string) => {
      const started = await call("POST", "/api/requests", { headers, body: { userId: user, text } });
      const requestId = (started.json as { requestId: string }).requestId;
      const runs = (await call("GET", "/api/agent-runs", { headers })).json as { id: string; status: string }[];
      return { requestId, runId: runs.find((run) => run.status === "queued")?.id as string };
    };

    const request = await open("almocei feijao");
    const cancelled = await call("POST", `/api/requests/${request.requestId}/cancel`, { headers });
    expect(cancelled.headers.get("x-braid-run-cancelled")).toBe(request.runId);
    // Nada mais aberto: o segundo pedido nao cancela nada.
    const again = await call("POST", `/api/requests/${request.requestId}/cancel`, { headers });
    expect(again.headers.get("x-braid-run-cancelled")).toBeNull();

    const run = await open("jantei sopa");
    const stranger = await call("POST", `/api/agent-runs/${run.runId}/cancel`, { headers: session(newUser()) });
    expect([stranger.status, stranger.headers.get("x-braid-run-cancelled")]).toEqual([404, null]);
    const stopped = await call("POST", `/api/agent-runs/${run.runId}/cancel`, { headers });
    expect(stopped.headers.get("x-braid-run-cancelled")).toBe(run.runId);
  });

  test.each([
    ["do pedido", (ids: { requestId: string; runId: string }) => `/api/requests/${ids.requestId}/cancel`],
    ["da execucao", (ids: { requestId: string; runId: string }) => `/api/agent-runs/${ids.runId}/cancel`],
  ])("o cancelamento %s avisa o auth da que roda no worker, e nao da que ja acabou (ADR 0087)", async (_, path) => {
    const user = newUser();
    const headers = session(user);
    const started = await call("POST", "/api/requests", { headers, body: { userId: user, text: "caminhei" } });
    const requestId = (started.json as { requestId: string }).requestId;
    // O worker de mentira: pega o job do usuario, e depois o fecha.
    const database = openAgentsDatabase(agentsPath);
    try {
      const store = new AgentsStore(database, { leaseMs: 60_000 });
      const [job] = await store.jobs.claim(["chat-turn"], 1, { userId: user });
      const ids = { requestId, runId: job?.runId as string };

      const running = await call("POST", path(ids), { headers });
      expect(running.headers.get("x-braid-run-cancelled")).toBe(ids.runId);

      await store.jobs.complete({ jobId: job?.id as string, fencingToken: job?.fencingToken as number }, { status: "cancelled" });
      const finished = await call("POST", path(ids), { headers });
      expect([finished.status, finished.headers.get("x-braid-run-cancelled")]).toEqual([200, null]);
    } finally {
      database.close();
    }
  });

  test("sem provedor ligado as opcoes do modo modelo sao 404, e a rota do modelo so recusa o corpo torto", async () => {
    const user = newUser();
    const headers = { ...session(user), origin: ORIGIN };

    const model = await call("POST", "/api/requests/model", { headers, body: { garbage: true } });
    expect(model.status).toBe(400);

    const options = await call("GET", "/api/requests/model/options", { headers });
    expect(options.status).toBe(404);
    expect(options.json).toEqual({ error: "Not Found" });
  });

  test("sem a identidade do gateway as operacoes continuam 401 com o mesmo corpo", async () => {
    for (const [method, path] of [
      ["POST", "/api/requests"],
      ["POST", "/api/requests/edit"],
      ["POST", "/api/requests/model"],
      ["GET", "/api/requests/model/options"],
      ["POST", "/api/requests/voice"],
      ["GET", "/api/requests"],
      ["GET", "/api/requests/01ARZ3NDEKTSV4RRFFQ69G5FAV"],
      ["POST", "/api/requests/01ARZ3NDEKTSV4RRFFQ69G5FAV/cancel"],
    ] as const) {
      const response = await call(method, path);
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.json, `${method} ${path}`).toEqual({ error: "Unauthorized" });
    }
  });
});
