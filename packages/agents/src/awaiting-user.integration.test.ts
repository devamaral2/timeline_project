import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
