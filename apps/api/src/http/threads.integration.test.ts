import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import type { RequestDto, ThreadDetailDto, ThreadPageDto } from "@repo/contracts";
import { threadDetailSchema, threadPageSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { SCHEDULE } from "../testing/scheduled-api-kit";

/**
 * As threads pelo Fastify, com `app.db` e `agents.db` de verdade (ADR 0045): toda acao de IA abre ou entra numa thread e tem
 * projeto, a situacao e da thread (com as duas rotas antigas como compatibilidade), e a thread de outro usuario nao existe.
 */

const GATEWAY_KEY = "threads-gateway-key-with-32-characters";
let ctx: SqliteTestContext;
let app: ApiTestApp;
let store: AgentsStore;
let dir: string;

const newUser = () => `threads-user-${randomUUID()}`;
const session = (userId: string) => ({ "x-auth-gateway-key": GATEWAY_KEY, "x-auth-user-id": userId, "x-auth-session-id": `session-${userId}` });

async function call<T = unknown>(method: string, path: string, userId: string, body?: unknown): Promise<{ status: number; json: T }> {
  const headers: Record<string, string> = { ...session(userId) };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "threads-api-"));
  const agentsPath = join(dir, "agents.sqlite");
  store = new AgentsStore(openAgentsDatabase(agentsPath));
  app = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY, API_HOST: "0.0.0.0", OPENROUTER_API_KEY: "", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" },
    { agentsDatabasePath: agentsPath },
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  store?.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("toda acao de IA tem thread e projeto", () => {
  test("cada rota que cria execucao termina com projeto na thread e na execucao, o padrao da pessoa quando o pedido nao nomeou um", async () => {
    const user = newUser();
    const created: { route: string; threadId: string; runId: string }[] = [];
    const record = (route: string, threadId: string, runId: string) => created.push({ route, threadId, runId });

    const chat = await call<{ requestId: string }>("POST", "/api/requests", user, { userId: user, text: "o que tenho amanha?" });
    expect(chat.status).toBe(202);
    const chatThread = await call<ThreadDetailDto>("GET", `/api/threads/${chat.json.requestId}`, user);
    record("chat", chatThread.json.id, chatThread.json.runs[0]?.id ?? "");

    const voice = await call<{ requestId: string }>("POST", "/api/requests/voice", user, { transcript: "comecei a estudar", clientMessageId: "v-1" });
    const edit = await call<{ requestId: string }>("POST", "/api/requests/edit", user, { userId: user, text: "mude", entityType: "task", entityId: "01H0TASK" });
    const run = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "pinte a sala" });
    const routine = await call<{ id: string }>("POST", "/api/requests/scheduled", user, { name: "Resumo", description: "Resuma o dia.", schedule: SCHEDULE });
    for (const [route, id] of [["voice", voice.json.requestId], ["edit", edit.json.requestId], ["agent-run", run.json.id]] as const) {
      const detail = await call<{ threadId: string }>("GET", `/api/agent-runs/${id}`, user);
      record(route, detail.json.threadId, id);
    }

    expect(voice.status).toBe(202);
    expect(edit.status).toBe(202);
    expect(routine.status).toBe(201);
    const threads = await call<ThreadPageDto>("GET", "/api/threads?limit=100", user);
    expect(threadPageSchema.safeParse(threads.json).error).toBeUndefined();
    expect(threads.json.items).toHaveLength(5);
    const projects = new Set(threads.json.items.map((thread) => thread.projectId));
    expect(projects.size).toBe(1);
    for (const thread of threads.json.items) {
      expect(thread.projectId).toEqual(expect.any(String));
      const detail = await call<ThreadDetailDto>("GET", `/api/threads/${thread.id}`, user);
      // A rotina ainda nao disparou: a thread existe, sem execucoes.
      expect(detail.json.runs.length).toBeGreaterThan(thread.kind === "routine" ? -1 : 0);
      for (const item of detail.json.runs) {
        expect(item.projectId).toBe(thread.projectId);
        expect(item.threadId).toBe(thread.id);
      }
    }
    for (const item of created) expect((await call<ThreadDetailDto>("GET", `/api/threads/${item.threadId}`, user)).json.runs.map((r) => r.id)).toContain(item.runId);
    expect(threads.json.items.find((thread) => thread.kind === "routine")).toMatchObject({ title: "Resumo", situation: "routines", status: null, runCount: 0 });
  });

  test("a execucao pedida com threadId entra na thread, no projeto dela; a thread de outro usuario e 404 e projectId junto e 400", async () => {
    const user = newUser();
    const first = await call<{ id: string; threadId: string; projectId: string }>("POST", "/api/agent-runs", user, { prompt: "um" });
    const second = await call<{ id: string; threadId: string; projectId: string }>("POST", "/api/agent-runs", user, { prompt: "dois", threadId: first.json.threadId });

    expect(second.status).toBe(201);
    expect(second.json).toMatchObject({ threadId: first.json.threadId, projectId: first.json.projectId });
    const detail = await call<ThreadDetailDto>("GET", `/api/threads/${first.json.threadId}`, user);
    expect(detail.json).toMatchObject({ runCount: 2, title: "um", lastRun: { id: second.json.id } });
    expect(detail.json.runs.map((run) => run.prompt)).toEqual(["um", "dois"]);
    expect((await call("POST", "/api/agent-runs", newUser(), { prompt: "x", threadId: first.json.threadId })).status).toBe(404);
    expect((await call("POST", "/api/agent-runs", user, { prompt: "x", threadId: first.json.threadId, projectId: first.json.projectId })).status).toBe(400);
  });
});

describe("a situacao e da thread", () => {
  test("decidir, limpar e filtrar a lista; a thread mostra o status da ultima execucao", async () => {
    const user = newUser();
    const a = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "a" });
    const b = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "b" });
    await call("POST", "/api/agent-runs", user, { prompt: "c" });

    const review = await call<ThreadDetailDto>("PUT", `/api/threads/${a.json.threadId}/situation`, user, { situation: "awaiting_review" });
    expect(threadDetailSchema.safeParse(review.json).error).toBeUndefined();
    expect(review.json).toMatchObject({ situation: "awaiting_review", status: "queued" });
    await call("PUT", `/api/threads/${b.json.threadId}/situation`, user, { situation: "reserved" });

    const waiting = await call<ThreadPageDto>("GET", "/api/threads?situation=awaiting_review", user);
    const reserved = await call<ThreadPageDto>("GET", "/api/threads?situation=reserved", user);
    const ordinary = await call<ThreadPageDto>("GET", "/api/threads?situation=none", user);
    expect(waiting.json.items.map((thread) => thread.id)).toEqual([a.json.threadId]);
    expect(reserved.json.items.map((thread) => thread.id)).toEqual([b.json.threadId]);
    expect(ordinary.json.items).toHaveLength(1);

    const cleared = await call<ThreadDetailDto>("PUT", `/api/threads/${a.json.threadId}/situation`, user, { situation: null });
    expect(cleared.json.situation).toBeNull();
    const finished = await call<ThreadDetailDto>("PUT", `/api/threads/${a.json.threadId}/situation`, user, { situation: "finished" });
    expect(finished.json.situation).toBe("finished");
    expect((await call<ThreadPageDto>("GET", "/api/threads?situation=finished", user)).json.items).toHaveLength(1);
  });

  test("a rotina volta a Rotinas ao limpar, e Rotinas nao se escolhe", async () => {
    const user = newUser();
    const routine = await call<{ taskId: string }>("POST", "/api/requests/scheduled", user, { name: "Resumo", description: "Resuma.", schedule: SCHEDULE });
    const id = routine.json.taskId;

    const put = await call<ThreadDetailDto>("PUT", `/api/threads/${id}/situation`, user, { situation: "finished" });
    expect(put).toMatchObject({ status: 200 });
    expect(put.json.situation).toBe("finished");
    expect((await call<ThreadDetailDto>("PUT", `/api/threads/${id}/situation`, user, { situation: null })).json.situation).toBe("routines");
    expect((await call("PUT", `/api/threads/${id}/situation`, user, { situation: "routines" })).status).toBe(400);
    expect((await call("PUT", `/api/threads/${id}/situation`, user, { situation: "archived" })).status).toBe(400);
    expect((await call("GET", "/api/threads?situation=bogus", user)).status).toBe(400);
    expect((await call("GET", "/api/threads?limit=101", user)).status).toBe(400);
  });

  test("a thread de outro usuario nao existe: ler e decidir sao 404 e ela nao aparece na lista", async () => {
    const owner = newUser();
    const stranger = newUser();
    const run = await call<{ threadId: string }>("POST", "/api/agent-runs", owner, { prompt: "meu" });

    expect((await call("GET", `/api/threads/${run.json.threadId}`, stranger)).status).toBe(404);
    expect((await call("PUT", `/api/threads/${run.json.threadId}/situation`, stranger, { situation: "finished" })).status).toBe(404);
    expect((await call("GET", "/api/threads/nao-existe", owner)).status).toBe(404);
    expect((await call<ThreadPageDto>("GET", "/api/threads", stranger)).json.items).toEqual([]);
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${run.json.threadId}`, owner)).json.situation).toBeNull();
  });

  test("a lista pagina por cursor, da atividade mais recente para a mais antiga", async () => {
    const user = newUser();
    const ids: string[] = [];
    for (const prompt of ["um", "dois", "tres"]) ids.push((await call<{ threadId: string }>("POST", "/api/agent-runs", user, { prompt })).json.threadId);

    const first = await call<ThreadPageDto>("GET", "/api/threads?limit=2", user);
    const second = await call<ThreadPageDto>("GET", `/api/threads?limit=2&cursor=${first.json.nextCursor}`, user);

    expect(first.json.items.map((thread) => thread.id)).toEqual([ids[2], ids[1]]);
    expect(second.json.items.map((thread) => thread.id)).toEqual([ids[0]]);
    expect(second.json.nextCursor).toBeNull();
  });

  test("as rotas antigas valem para a thread: skip-review e a situacao da execucao", async () => {
    const user = newUser();
    const chat = await call<{ requestId: string }>("POST", "/api/requests", user, { userId: user, text: "oi" });
    const id = chat.json.requestId;

    expect((await call("PUT", `/api/requests/${id}/skip-review`, user, { choice: "bookmarked" })).status).toBe(200);
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBe("reserved");
    expect((await call("PUT", `/api/requests/${id}/skip-review`, user, { skipReview: false })).status).toBe(200);
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBe("awaiting_review");
    // O pedido le a situacao da thread, na linguagem de antes, e as flags saem dela.
    const request = await call<RequestDto>("GET", `/api/requests/${id}`, user);
    expect(request.json).toMatchObject({ skipReview: false, bookmarked: false });
    await call("PUT", `/api/requests/${id}/skip-review`, user, { choice: "reviewed" });
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBeNull();

    // Uma mensagem nova da conversa tira a thread da situacao.
    await call("PUT", `/api/threads/${id}/situation`, user, { situation: "reserved" });
    await call("POST", "/api/requests", user, { userId: user, text: "mais uma", sessionId: id, clientMessageId: "m-2" });
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBeNull();
  });
});
