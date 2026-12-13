import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentWorker, awaitingUser, type JobHandler } from "./agent-worker";
import { AgentsStore } from "./agents-store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * A regra de vida de `awaiting_user` (Aguardando resposta, ADR 0046): o agente parou numa pergunta para a pessoa. Nao e
 * terminada (a resposta abre a execucao seguinte), nao e fila nem rodando (ninguem a conduz, entao nao ha o que cancelar
 * como as outras) e o varredor das execucoes travadas nao a fecha.
 */

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const HOUR = 3600_000;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 13, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000 });
});
afterEach(() => temp.cleanup());

const types = async (runId: string) => (await store.log.read(runId)).map((entry) => entry.type);

describe("o banco aceita a execucao aguardando resposta", () => {
  it("nasce aguardando, comecada e nao encerrada: sem `finished_at` e sem `run.finished` no log", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "chat-turn", status: "awaiting_user", phase: "asked" });

    expect(run).toMatchObject({ status: "awaiting_user", phase: "asked", startedAt: new Date(clock), finishedAt: null });
    expect(await types(run.id)).toEqual(["run.queued"]);
  });

  it("a thread mostra o status da ultima execucao: aguardando resposta", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "chat-turn", status: "awaiting_user" });

    const thread = await store.threads.summary(run.threadId, "u1");

    expect(thread?.lastRun).toMatchObject({ id: run.id, status: "awaiting_user" });
  });

  it("o job continua com os cinco status de sempre: a fila nunca guarda `awaiting_user`", async () => {
    const { run } = await store.enqueueRun({ userId: "u1", kind: "agent" });

    await expect(
      temp.database.execute(sql`UPDATE agent_jobs SET status = 'awaiting_user' WHERE run_id = ${run.id}`),
    ).rejects.toThrow(/CHECK|constraint/i);
  });
});

describe("a execucao aguardando resposta nao esta encerrada", () => {
  it("o relato volta a escrever nela: muda a fase, sai de aguardando para rodando e volta", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "chat-turn", status: "running" });

    const asked = await store.runs.update(run.id, { status: "awaiting_user", phase: "asked" });
    const resumed = await store.runs.update(run.id, { status: "running", phase: null });

    expect(asked).toMatchObject({ applied: true, run: { status: "awaiting_user", phase: "asked", finishedAt: null } });
    expect(resumed).toMatchObject({ applied: true, run: { status: "running" } });
  });

  it("e fechada por quem a conduz: concluir a execucao aguardando grava o fim", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "chat-turn", status: "awaiting_user" });
    clock += 5000;

    const settled = await store.settleRun(run.id, { status: "succeeded" });

    expect(settled).toMatchObject({ settled: true, run: { status: "succeeded", finishedAt: new Date(clock) } });
    expect(await types(run.id)).toEqual(["run.queued", "run.finished"]);
  });
});

describe("ninguem trava nem cancela a execucao aguardando resposta", () => {
  it("o varredor das execucoes paradas a deixa em paz, por mais velha que seja", async () => {
    const waiting = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "a", status: "awaiting_user" });
    const stuck = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "b", status: "running" });
    clock += 48 * HOUR;

    const idle = await store.runs.listIdle({ kind: "deploy", idleSince: new Date(clock - HOUR) });

    expect(idle.map((run) => run.id)).toEqual([stuck.run.id]);
    expect((await store.runs.get(waiting.run.id))?.status).toBe("awaiting_user");
  });

  it("o pedido de cancelamento nao a vira cancelada: sem job aberto, nao ha o que parar", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "chat-turn", status: "awaiting_user" });

    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("not_found");
    expect((await store.runs.get(run.id))?.status).toBe("awaiting_user");
  });
});

describe("o handler que devolve `awaitingUser` deixa a execucao aguardando resposta", () => {
  async function runWith(handler: JobHandler, conversationId?: string) {
    const enqueued = conversationId
      ? await store.enqueueTurn(conversationId, { userId: "u1", turnId: `t-${Math.random()}`, payload: { text: "oi" } })
      : await store.enqueueRun({ userId: "u1", kind: "chat-turn" });
    const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
    await worker.tick();
    await worker.idle();
    return enqueued;
  }

  it("a execucao fica `awaiting_user` sem `finished_at`, com o resultado e o fim no log; o job fecha concluido", async () => {
    const { run: queued, job } = await runWith(async () => awaitingUser({ text: "Qual projeto?" }));

    const run = await store.runs.get(queued.id);
    expect(run).toMatchObject({ status: "awaiting_user", result: { text: "Qual projeto?" }, finishedAt: null, error: null });
    expect((await store.jobs.get(job.id))?.status).toBe("succeeded");
    const finished = (await store.log.read(queued.id)).filter((entry) => entry.type === "run.finished");
    expect(finished.map((entry) => entry.payload)).toEqual([{ status: "awaiting_user", error: null }]);
  });

  it("a thread mostra Aguardando resposta e a situacao dela nao muda", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    // A pessoa reservou a thread enquanto o agente trabalhava na mensagem dela.
    await runWith(async ({ store: running }) => {
      await running.threads.setSituation(conversation.id, "reserved", "u1");
      return awaitingUser({ text: "Qual?" });
    }, conversation.id);

    const thread = await store.threads.summary(conversation.id, "u1");
    expect(thread?.lastRun?.status).toBe("awaiting_user");
    expect((await store.threads.get(conversation.id, "u1"))?.situation).toBe("reserved");
  });

  it("um handler que so devolve o resultado segue concluindo a execucao", async () => {
    const { run: queued } = await runWith(async () => ({ text: "pronto" }));

    expect(await store.runs.get(queued.id)).toMatchObject({ status: "succeeded", finishedAt: new Date(clock) });
  });
});

describe("a mensagem seguinte da pessoa tira a thread de Aguardando resposta", () => {
  async function ask(conversationId: string, turnId: string) {
    const { run } = await store.enqueueTurn(conversationId, { userId: "u1", turnId, payload: { text: "oi" } });
    clock += 1000;
    const worker = new AgentWorker({ store, handlers: { "chat-turn": async () => awaitingUser({ text: "Qual?" }) }, heartbeatMs: 0 });
    await worker.tick();
    await worker.idle();
    return run.id;
  }

  it("a execucao antiga fecha concluida, no instante em que perguntou, e a thread passa a mostrar a nova", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const asked = await ask(conversation.id, "t1");
    const askedAt = (await store.runs.get(asked))?.updatedAt;
    clock += 60_000;

    const answer = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t2", payload: { text: "o projeto Casa" } });

    expect(await store.runs.get(asked)).toMatchObject({ status: "succeeded", finishedAt: askedAt, result: { text: "Qual?" } });
    expect((await store.threads.summary(conversation.id, "u1"))?.lastRun).toMatchObject({ id: answer.run.id, status: "queued" });
  });

  it("repetir o mesmo turno (a chave de deduplicacao) nao e uma resposta nova: a pergunta segue aguardando", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    await ask(conversation.id, "t1");

    const repeated = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "oi" } });

    expect(repeated.created).toBe(false);
    expect((await store.threads.summary(conversation.id, "u1"))?.lastRun?.status).toBe("awaiting_user");
  });

  it("a pergunta de outra conversa segue aguardando", async () => {
    const mine = (await store.conversations.create({ userId: "u1" })).conversation;
    const other = (await store.conversations.create({ userId: "u1" })).conversation;
    const asked = await ask(other.id, "t1");

    await store.enqueueTurn(mine.id, { userId: "u1", turnId: "t2", payload: { text: "oi" } });

    expect((await store.runs.get(asked))?.status).toBe("awaiting_user");
  });
});
