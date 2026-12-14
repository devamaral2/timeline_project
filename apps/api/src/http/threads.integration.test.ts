import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import type { RequestDto, ThreadDetailDto, ThreadPageDto } from "@repo/contracts";
import { threadDetailSchema, threadPageSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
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
    expect(threads.json.items.find((thread) => thread.kind === "routine")).toMatchObject({ title: "Resumo", situation: "routines", status: null, runCount: 0, schedule: { mode: "repeat" } });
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
  test("toda thread nasce em Aguardando revisao; decidir e filtrar a lista; a thread mostra o status da ultima execucao", async () => {
    const user = newUser();
    const a = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "a" });
    const b = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "b" });
    const c = await call<{ id: string; threadId: string }>("POST", "/api/agent-runs", user, { prompt: "c" });
    const chat = await call<{ requestId: string }>("POST", "/api/requests", user, { userId: user, text: "oi" });

    // Todas nascem em Aguardando revisao: a execucao avulsa e a conversa.
    const born = await call<ThreadPageDto>("GET", "/api/threads?situation=awaiting_review", user);
    expect(born.json.items.map((thread) => thread.id).sort()).toEqual([a.json.threadId, b.json.threadId, c.json.threadId, chat.json.requestId].sort());
    expect(born.json.items.every((thread) => thread.situation === "awaiting_review" && thread.schedule === null)).toBe(true);

    const review = await call<ThreadDetailDto>("PUT", `/api/threads/${a.json.threadId}/situation`, user, { situation: "awaiting_review" });
    expect(threadDetailSchema.safeParse(review.json).error).toBeUndefined();
    expect(review.json).toMatchObject({ situation: "awaiting_review", status: "queued" });
    await call("PUT", `/api/threads/${b.json.threadId}/situation`, user, { situation: "reserved" });
    await call("PUT", `/api/threads/${c.json.threadId}/situation`, user, { situation: "finished" });

    const waiting = await call<ThreadPageDto>("GET", "/api/threads?situation=awaiting_review", user);
    const reserved = await call<ThreadPageDto>("GET", "/api/threads?situation=reserved", user);
    const finished = await call<ThreadPageDto>("GET", "/api/threads?situation=finished", user);
    expect(waiting.json.items.map((thread) => thread.id).sort()).toEqual([a.json.threadId, chat.json.requestId].sort());
    expect(reserved.json.items.map((thread) => thread.id)).toEqual([b.json.threadId]);
    expect(finished.json.items.map((thread) => thread.id)).toEqual([c.json.threadId]);
    // `none` e `null` nao existem mais.
    expect((await call("GET", "/api/threads?situation=none", user)).status).toBe(400);
    expect((await call("PUT", `/api/threads/${a.json.threadId}/situation`, user, { situation: null })).status).toBe(400);
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${a.json.threadId}`, user)).json.situation).toBe("awaiting_review");
  });

  test("a linha antiga sem situacao (nulo) sai como Aguardando revisao, no detalhe e no filtro", async () => {
    const user = newUser();
    const run = await call<{ threadId: string }>("POST", "/api/agent-runs", user, { prompt: "antiga" });
    await store.database.execute(sql`UPDATE agent_threads SET situation = NULL WHERE id = ${run.json.threadId}`);

    expect((await call<ThreadDetailDto>("GET", `/api/threads/${run.json.threadId}`, user)).json.situation).toBe("awaiting_review");
    const waiting = await call<ThreadPageDto>("GET", "/api/threads?situation=awaiting_review", user);
    expect(waiting.json.items).toMatchObject([{ id: run.json.threadId, situation: "awaiting_review" }]);
  });

  test("a rotina e a agendada de uma vez nao mudam de situacao (409); Rotinas nao se escolhe", async () => {
    const user = newUser();
    const routine = await call<{ taskId: string }>("POST", "/api/requests/scheduled", user, { name: "Resumo", description: "Resuma.", schedule: SCHEDULE });
    const single = await call<{ taskId: string }>("POST", "/api/requests/scheduled", user, { name: "Uma vez", description: "Lembre.", schedule: { ...SCHEDULE, mode: "once", date: "2099-04-01" } });
    const id = routine.json.taskId;

    // A rotina fica em Rotinas e a de uma vez em Reservadas, as duas com o agendamento (a lista diz qual e qual).
    const listed = await call<ThreadPageDto>("GET", "/api/threads", user);
    expect(listed.json.items.find((thread) => thread.id === id)).toMatchObject({ situation: "routines", schedule: { mode: "repeat" } });
    expect(listed.json.items.find((thread) => thread.id === single.json.taskId)).toMatchObject({ situation: "reserved", status: null, schedule: { mode: "once" } });
    const detail = await call<ThreadDetailDto>("GET", `/api/threads/${single.json.taskId}`, user);
    expect(threadDetailSchema.safeParse(detail.json).error).toBeUndefined();
    expect(detail.json.schedule).toMatchObject({ mode: "once", agentName: "Uma vez",description: "Lembre.", rule: { mode: "once", date: "2099-04-01" } });

    for (const taskId of [id, single.json.taskId]) {
      for (const situation of ["awaiting_review", "reserved", "finished"]) {
        expect((await call("PUT", `/api/threads/${taskId}/situation`, user, { situation })).status).toBe(409);
      }
    }
    expect((await call<ThreadDetailDto>("GET",`/api/threads/${id}`, user)).json.situation).toBe("routines");
    expect((await call("PUT", `/api/threads/${id}/situation`, user, { situation: "routines" })).status).toBe(400);
    expect((await call("PUT", `/api/threads/${id}/situation`, user, { situation: "archived" })).status).toBe(400);
    expect((await call("GET", "/api/threads?situation=bogus", user)).status).toBe(400);
    expect((await call("GET", "/api/threads?limit=101", user)).status).toBe(400);
  });

  test("a de uma vez que disparou e acabou vira thread comum em Aguardando revisao e a pessoa passa a decidi-la", async () => {
    const user = newUser();
    const created = await call<{ taskId: string }>("POST", "/api/requests/scheduled", user, { name: "Uma vez", description: "Lembre.", schedule: { ...SCHEDULE, mode: "once", date: "2099-04-01" } });
    const id = created.json.taskId;
    // O varredor pega o que venceu (de todos os testes do arquivo, que dividem o banco) e o worker fecha cada execucao.
    await store.schedules.claimDue({ now: new Date("2099-04-01T11:00:00.000Z"), limit: 1000, advance: () => null });
    for (const job of await store.jobs.claim([SCHEDULED_RUN_KIND], 1000)) {
      await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, { status: "succeeded" });
    }

    const thread = await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user);
    expect(thread.json).toMatchObject({ situation: "awaiting_review", schedule: null, status: "succeeded", runCount: 1 });
    expect((await call<ThreadDetailDto>("PUT", `/api/threads/${id}/situation`, user, { situation: "reserved" })).json.situation).toBe("reserved");
  });

  test("a thread de outro usuario nao existe: ler e decidir sao 404 e ela nao aparece na lista", async () => {
    const owner = newUser();
    const stranger = newUser();
    const run = await call<{ threadId: string }>("POST", "/api/agent-runs", owner, { prompt: "meu" });

    expect((await call("GET", `/api/threads/${run.json.threadId}`, stranger)).status).toBe(404);
    expect((await call("PUT", `/api/threads/${run.json.threadId}/situation`, stranger, { situation: "finished" })).status).toBe(404);
    expect((await call("GET", "/api/threads/nao-existe", owner)).status).toBe(404);
    expect((await call<ThreadPageDto>("GET", "/api/threads", stranger)).json.items).toEqual([]);
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${run.json.threadId}`, owner)).json.situation).toBe("awaiting_review");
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
    // Revisada era "sem situacao": agora a thread nao tem isso, e Revisada e Finalizadas.
    await call("PUT", `/api/requests/${id}/skip-review`, user, { choice: "reviewed" });
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBe("finished");

    // Uma mensagem nova da conversa reservada ou finalizada a devolve a Aguardando revisao.
    await call("POST", "/api/requests", user, { userId: user, text: "mais uma", sessionId: id, clientMessageId: "m-2" });
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBe("awaiting_review");
    await call("PUT", `/api/threads/${id}/situation`, user, { situation: "reserved" });
    await call("POST", "/api/requests", user, { userId: user, text: "e outra", sessionId: id, clientMessageId: "m-3" });
    expect((await call<ThreadDetailDto>("GET", `/api/threads/${id}`, user)).json.situation).toBe("awaiting_review");
  });
});
