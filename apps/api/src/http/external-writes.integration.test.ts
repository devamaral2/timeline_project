import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { SqliteWriteRequestStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { as, type TestIdentity } from "../testing/auth-badges";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * A decisao de um pedido de escrita num servico externo (spec #569, ADR 0095): so a sessao da pessoa dona. A API so grava a
 * decisao; quem executa e o worker.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let requests: SqliteWriteRequestStore;
let store: AgentsStore;
let dir: string;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  requests = new SqliteWriteRequestStore(ctx.db);
  dir = mkdtempSync(join(tmpdir(), "external-writes-api-"));
  const agentsPath = join(dir, "agents.sqlite");
  store = new AgentsStore(openAgentsDatabase(agentsPath));
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, API_HOST: "0.0.0.0" }, { agentsDatabasePath: agentsPath });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const newUser = () => `writes-user-${randomUUID()}`;

async function call(method: string, path: string, userId: string, identity: Omit<TestIdentity, "userId"> = {}) {
  const response = await fetch(`${app.url}${path}`, { method, headers: as(userId, { sessionId: `session-${userId}`, ...identity }) });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const card = { action: "Fazer o merge de um pull request em ana/app (#7)", fields: [{ label: "Número do pull request", value: "7" }] };

/** A execução de um turno de conversa, que é quem pede. */
async function askingRun(userId: string) {
  const { conversation } = await store.conversations.create({ userId, title: "Conversa" });
  return (await store.enqueueTurn(conversation.id, { userId, turnId: randomUUID(), payload: { text: "faca o merge", route: "steps" } })).run;
}

/** O pedido como o worker o grava ao reter a escrita. */
async function held(userId: string, patch: { runId?: string; threadId?: string; origin?: "model" | "tool"; expiresAt?: Date } = {}) {
  const createdAt = new Date("2099-03-02T10:00:00.000Z");
  return requests.create({
    userId,
    runId: patch.runId ?? (await askingRun(userId)).id,
    threadId: patch.threadId ?? `thread-${userId}`,
    toolCallId: `call-${randomUUID()}`,
    service: "github",
    tool: "merge_pull_request",
    operation: "pull_request.merge",
    destination: { target: "ana/app", number: 7 },
    allowable: true,
    args: JSON.stringify({ pullNumber: 7, nonce: randomUUID() }),
    digest: "d".repeat(32) + randomUUID().replaceAll("-", ""),
    card,
    origin: patch.origin ?? "model",
    createdAt,
    expiresAt: patch.expiresAt ?? new Date("2099-03-09T10:00:00.000Z"),
  });
}

const listed = async (userId: string, query: string) => (await call("GET", `/api/external-writes?${query}`, userId)).json.requests as Record<string, unknown>[];
const approve = (userId: string, id: string, identity?: Omit<TestIdentity, "userId">) => call("POST", `/api/external-writes/${id}/approval`, userId, identity);
const reject = (userId: string, id: string, identity?: Omit<TestIdentity, "userId">) => call("POST", `/api/external-writes/${id}/rejection`, userId, identity);
const statusOf = async (userId: string, runId: string) => (await requests.list(userId, { runId })).map((request) => request.status);

describe("os pedidos de aprovacao pela API", () => {
  test("lista os da execução e os da conversa, com o cartão gravado e o aviso de conteúdo de fora, sem parâmetros crus nem resumo", async () => {
    const userId = newUser();
    const first = await held(userId, { runId: "run-1", threadId: "conversa-1" });
    const second = await held(userId, { runId: "run-2", threadId: "conversa-1", origin: "tool" });

    expect(await listed(userId, "runId=run-1")).toEqual([
      { id: first.id, runId: "run-1", threadId: "conversa-1", service: "github", status: "pending", readOutside: false, createdAt: "2099-03-02T10:00:00.000Z", ...card },
    ]);
    expect((await listed(userId, "threadId=conversa-1")).map((request) => [request.id, request.readOutside])).toEqual([[first.id, false], [second.id, true]]);
  });

  test("a listagem pede a execução ou a conversa, uma só", async () => {
    const userId = newUser();

    for (const query of ["", "runId=a&threadId=b", "runId="]) {
      expect((await call("GET", `/api/external-writes?${query}`, userId)).status).toBe(400);
    }
  });

  test("aprovar grava a decisão; repetir não muda nada e recusar depois é conflito", async () => {
    const userId = newUser();
    const request = await held(userId);

    const approved = await approve(userId, request.id);

    expect(approved).toMatchObject({ status: 200, json: { id: request.id, status: "approved" } });
    expect(await approve(userId, request.id)).toMatchObject({ status: 200, json: { status: "approved" } });
    expect((await reject(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["approved"]);
  });

  test("recusar grava a decisão e um pedido recusado não se aprova", async () => {
    const userId = newUser();
    const request = await held(userId);

    expect(await reject(userId, request.id)).toMatchObject({ status: 200, json: { status: "rejected" } });
    expect(await reject(userId, request.id)).toMatchObject({ status: 200, json: { status: "rejected" } });
    expect((await approve(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["rejected"]);
  });

  test("só a sessão decide e lê: chave de acesso, token de execução, link da agenda e chave de dispositivo recebem recusa", async () => {
    const userId = newUser();
    const request = await held(userId);
    const others: Omit<TestIdentity, "userId">[] = [
      { credential: "access-key" },
      { credential: "run-token", runId: request.runId },
      { credential: "share-link" },
      { credential: "device-key", permission: "transcription" },
    ];

    for (const identity of others) {
      expect([403, 401]).toContain((await approve(userId, request.id, identity)).status);
      expect([403, 401]).toContain((await reject(userId, request.id, identity)).status);
      expect([403, 401]).toContain((await call("GET", `/api/external-writes?runId=${request.runId}`, userId, identity)).status);
    }
    expect(await statusOf(userId, request.runId)).toEqual(["pending"]);
  });

  test("o pedido de outra pessoa não aparece nem se decide, e responde como o que não existe", async () => {
    const owner = newUser();
    const other = newUser();
    const request = await held(owner);

    const foreign = await approve(other, request.id);

    expect(foreign.status).toBe(404);
    expect(foreign).toEqual(await approve(other, "nao-existe"));
    expect((await reject(other, request.id)).status).toBe(404);
    expect(await listed(other, `runId=${request.runId}`)).toEqual([]);
    expect(await listed(other, `threadId=${request.threadId}`)).toEqual([]);
    expect(await statusOf(owner, request.runId)).toEqual(["pending"]);
  });

  test("o pedido vencido não se aprova e aparece como vencido, mesmo antes de o worker passar", async () => {
    const userId = newUser();
    const request = await held(userId, { expiresAt: new Date("2000-01-01T00:00:00.000Z") });

    expect(await listed(userId, `runId=${request.runId}`)).toMatchObject([{ status: "expired" }]);
    expect((await approve(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["expired"]);
  });

  test.each([
    ["cancelada", async (run: { id: string; userId: string }) => void (await store.jobs.requestCancel(run.id, run.userId))],
    ["apagada", async (run: { conversationId: string | null; userId: string }) => void (await store.conversations.delete(run.conversationId!, run.userId))],
  ] as const)("o pedido de execução %s não se aprova, e o cartão diz o motivo", async (word, kill) => {
    const userId = newUser();
    const run = await askingRun(userId);
    const request = await held(userId, { runId: run.id });
    await kill(run);

    const refused = await approve(userId, request.id);

    expect(refused.status).toBe(409);
    expect(await listed(userId, `runId=${run.id}`)).toMatchObject([{ status: "expired", detail: expect.stringContaining(word) }]);
  });
});
