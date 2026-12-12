import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { ConversationNotFoundError } from "./errors";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const tick = (ms = 1000) => {
  clock += ms;
};

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000 });
});
afterEach(() => temp.cleanup());

describe("conversas", () => {
  it("cria, le e muda titulo, projeto e metadados (a escolha de revisao mora em meta)", async () => {
    const { conversation, created } = await store.conversations.create({
      userId: "u1",
      title: "Planejar a semana",
      projectId: "p1",
      meta: { mode: "model", skipReview: false },
    });

    expect(created).toBe(true);
    expect(conversation).toMatchObject({ userId: "u1", kind: "chat", title: "Planejar a semana", projectId: "p1", externalKey: null });
    expect(await store.conversations.get(conversation.id, "u1")).toEqual(conversation);
    expect(await store.conversations.get(conversation.id, "u2")).toBeUndefined();

    tick();
    const renamed = await store.conversations.update(conversation.id, { title: "Semana 50", projectId: null, meta: { skipReview: true } }, "u1");

    expect(renamed).toMatchObject({ title: "Semana 50", projectId: null, meta: { mode: "model", skipReview: true }, updatedAt: new Date(clock) });
    expect(await store.conversations.update(conversation.id, { title: "x" }, "u2")).toBeUndefined();
  });

  it("a sessao local e idempotente pela identidade externa, por usuario e tipo", async () => {
    const first = await store.conversations.create({ userId: "u1", kind: "local", externalKey: "sessao-1", title: "Local" });
    const again = await store.conversations.create({ userId: "u1", kind: "local", externalKey: "sessao-1", title: "Outro" });
    const otherUser = await store.conversations.create({ userId: "u2", kind: "local", externalKey: "sessao-1" });

    expect(again.created).toBe(false);
    expect(again.conversation).toEqual(first.conversation);
    expect(otherUser.conversation.id).not.toBe(first.conversation.id);
    expect((await store.conversations.findByExternalKey("u1", "local", "sessao-1"))?.id).toBe(first.conversation.id);
    expect(await store.conversations.findByExternalKey("u1", "chat", "sessao-1")).toBeUndefined();
  });

  it("lista as do usuario da mais recente para a mais antiga, por tipo e projeto", async () => {
    const a = (await store.conversations.create({ userId: "u1", title: "a", projectId: "p1" })).conversation;
    tick();
    const b = (await store.conversations.create({ userId: "u1", title: "b" })).conversation;
    tick();
    const local = (await store.conversations.create({ userId: "u1", kind: "local", externalKey: "s" })).conversation;
    await store.conversations.create({ userId: "u2", title: "de outro" });
    tick();
    await store.conversations.update(a.id, { title: "a2" }, "u1");

    expect((await store.conversations.list("u1")).map((c) => c.id)).toEqual([a.id, local.id, b.id]);
    expect((await store.conversations.list("u1", { kind: "chat" })).map((c) => c.id)).toEqual([a.id, b.id]);
    expect((await store.conversations.list("u1", { projectId: "p1" })).map((c) => c.id)).toEqual([a.id]);
    expect((await store.conversations.list("u1", { limit: 1 })).map((c) => c.id)).toEqual([a.id]);
  });

  it("apagar a conversa apaga os turnos e o log deles", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const { run } = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { prompt: "oi" } });

    expect(await store.conversations.delete(conversation.id, "u2")).toBe(false);
    expect(await store.conversations.delete(conversation.id, "u1")).toBe(true);

    expect(await store.runs.get(run.id)).toBeUndefined();
    expect(await store.log.read(run.id)).toEqual([]);
    expect(await store.jobs.forRun(run.id)).toBeUndefined();
  });
});

describe("turnos: uma execucao por turno, um por vez por conversa", () => {
  it("o turno e uma execucao da conversa, com o projeto dela e a chave de deduplicacao do turno", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1", projectId: "p1" });
    tick();

    const first = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "msg-1", payload: { prompt: "oi" } });
    const retry = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "msg-1", payload: { prompt: "oi" } });

    expect(first.created).toBe(true);
    expect(first.run).toMatchObject({ kind: "chat-turn", conversationId: conversation.id, projectId: "p1", payload: { prompt: "oi" } });
    expect(first.job).toMatchObject({ concurrencyKey: conversation.id, dedupeKey: "msg-1" });
    expect(retry.created).toBe(false);
    expect(retry.run.id).toBe(first.run.id);
    expect((await store.conversations.get(conversation.id, "u1"))?.updatedAt).toEqual(new Date(clock));
    expect(await store.runs.list("u1", { conversationId: conversation.id })).toHaveLength(1);
  });

  it("os turnos da mesma conversa rodam na ordem, um por vez; outra conversa nao espera", async () => {
    const a = (await store.conversations.create({ userId: "u1" })).conversation;
    const b = (await store.conversations.create({ userId: "u1" })).conversation;
    const a1 = await store.enqueueTurn(a.id, { userId: "u1", turnId: "a1" });
    const a2 = await store.enqueueTurn(a.id, { userId: "u1", turnId: "a2" });
    const b1 = await store.enqueueTurn(b.id, { userId: "u1", turnId: "b1" });

    const first = await store.jobs.claim(["chat-turn"], 10);
    expect(first.map((job) => job.id).sort()).toEqual([a1.job.id, b1.job.id].sort());

    const aJob = first.find((job) => job.id === a1.job.id);
    await store.jobs.complete({ jobId: a1.job.id, fencingToken: aJob?.fencingToken ?? 0 }, { status: "succeeded" });
    const next = await store.jobs.claim(["chat-turn"], 10);

    expect(next.map((job) => job.id)).toEqual([a2.job.id]);
  });

  it("um turno nao entra na conversa de outro usuario nem na que nao existe", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });

    await expect(store.enqueueTurn(conversation.id, { userId: "u2", turnId: "t" })).rejects.toBeInstanceOf(ConversationNotFoundError);
    await expect(store.enqueueTurn("nao-existe", { userId: "u1", turnId: "t" })).rejects.toBeInstanceOf(ConversationNotFoundError);
    expect(await store.runs.list("u2")).toEqual([]);
  });

  it("lista os turnos na ordem em que nasceram", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const t1 = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "1" });
    const t2 = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "2" });

    const turns = await store.runs.list("u1", { conversationId: conversation.id, order: "asc" });

    expect(turns.map((run) => run.id)).toEqual([t1.run.id, t2.run.id]);
  });
});
