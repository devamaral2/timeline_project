import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  LOCAL_CHAT_STALE_AFTER_MS, LOCAL_CHAT_TURN_KIND, SweepLocalChatTurnsUseCase,
} from "./sweep-local-chat-turns";

/**
 * A varredura do turno do chat local (ADR 0032) sobre um `agents.db` de verdade e um relogio que o teste move: o turno
 * aberto cujo desktop parou de relatar vira interrompido no instante do ultimo relato. Nenhum job conduz esse turno, entao
 * ninguem mais o fecha.
 */
const MINUTE = 60_000;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const now = () => new Date(clock);

beforeEach(() => {
  clock = Date.UTC(2026, 11, 12, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now });
});
afterEach(() => temp.cleanup());

const sweep = () => new SweepLocalChatTurnsUseCase(store, now).execute();

async function turn(options: { userId?: string; id: string; status?: "queued" | "running"; phase?: string; kind?: string }) {
  const userId = options.userId ?? "u1";
  const { conversation } = await store.conversations.create({ userId, kind: "local", externalKey: `session-${options.id}` });
  const { run } = await store.recordRun({
    userId, kind: options.kind ?? LOCAL_CHAT_TURN_KIND, externalKey: options.id, conversationId: conversation.id,
    status: options.status ?? "running", phase: options.phase ?? "running", payload: { message: "oi" }, meta: { turnId: options.id },
  });
  return run;
}

describe("o turno aberto sem sinal de vida vira interrompido", () => {
  test("o relato recente mantem o turno vivo, e o batimento renova o prazo", async () => {
    const run = await turn({ id: "t1" });

    clock += LOCAL_CHAT_STALE_AFTER_MS - MINUTE;
    expect(await sweep()).toEqual({ interrupted: 0 });
    await store.runs.update(run.id, {});
    clock += LOCAL_CHAT_STALE_AFTER_MS - MINUTE;

    expect(await sweep()).toEqual({ interrupted: 0 });
    expect((await store.runs.get(run.id))?.status).toBe("running");
  });

  test.each([
    ["rodando", { status: "running", phase: "running" }],
    ["esperando a pessoa", { status: "running", phase: "waiting" }],
    ["preparando", { status: "queued", phase: "preparing" }],
  ] as const)("o turno %s sem relato pelo prazo fecha como interrompido, no instante do ultimo relato", async (_name, state) => {
    const run = await turn({ id: "t1", ...state });
    const lastReport = run.updatedAt;

    clock += LOCAL_CHAT_STALE_AFTER_MS + MINUTE;

    expect(await sweep()).toEqual({ interrupted: 1 });
    expect(await store.runs.get(run.id)).toMatchObject({
      status: "failed", phase: "interrupted", finishedAt: lastReport, error: expect.stringMatching(/^unavailable:/),
    });
    expect((await store.log.read(run.id)).at(-1)).toMatchObject({ type: "run.finished", payload: { status: "failed" } });
  });

  test("a varredura de novo nao fecha de novo, e o turno que ja terminou nao e tocado", async () => {
    const open = await turn({ id: "open" });
    const done = await turn({ id: "done" });
    await store.settleRun(done.id, { status: "succeeded", phase: "completed", result: { text: "Ok." } });

    clock += LOCAL_CHAT_STALE_AFTER_MS + MINUTE;

    expect(await sweep()).toEqual({ interrupted: 1 });
    expect(await sweep()).toEqual({ interrupted: 0 });
    expect(await store.runs.get(done.id)).toMatchObject({ status: "succeeded", phase: "completed" });
    expect((await store.runs.get(open.id))?.phase).toBe("interrupted");
  });

  test("fecha o turno de qualquer usuario e deixa em paz a execucao de outro tipo", async () => {
    const mine = await turn({ id: "a", userId: "u1" });
    const theirs = await turn({ id: "b", userId: "u2" });
    const deploy = await turn({ id: "c", kind: "deploy" });

    clock += LOCAL_CHAT_STALE_AFTER_MS + MINUTE;

    expect(await sweep()).toEqual({ interrupted: 2 });
    expect((await store.runs.get(mine.id))?.phase).toBe("interrupted");
    expect((await store.runs.get(theirs.id))?.phase).toBe("interrupted");
    expect((await store.runs.get(deploy.id))?.status).toBe("running");
  });

  test("o relato que chega entre a lista e o fim mantem o turno vivo", async () => {
    const run = await turn({ id: "t1" });
    clock += LOCAL_CHAT_STALE_AFTER_MS + MINUTE;
    const listed = store.runs.listIdle.bind(store.runs);
    store.runs.listIdle = async (filter) => {
      const idle = await listed(filter);
      await store.runs.update(run.id, { phase: "running" });
      return idle;
    };

    expect(await sweep()).toEqual({ interrupted: 0 });
    expect((await store.runs.get(run.id))?.status).toBe("running");
  });
});
