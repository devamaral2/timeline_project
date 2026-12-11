import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

describe("agentes e execucoes", () => {
  it("um agente e uma execucao pertencem a um usuario, e a execucao leva tipo, projeto logico e metadados livres", async () => {
    const agent = await store.agents.create({ userId: "u1", name: "Agenda", config: { model: "faux" } });
    const { run, job, created } = await store.enqueueRun({
      userId: "u1",
      agentId: agent.id,
      kind: "voice",
      projectId: "project-1",
      payload: { prompt: "marque uma reuniao", source: { channel: "voz" } },
    });

    expect(created).toBe(true);
    expect(run).toMatchObject({
      userId: "u1",
      agentId: agent.id,
      kind: "voice",
      projectId: "project-1",
      status: "queued",
      payload: { prompt: "marque uma reuniao", source: { channel: "voz" } },
    });
    expect(job).toMatchObject({ runId: run.id, userId: "u1", kind: "voice", status: "queued" });
    expect(await store.agents.get(agent.id, "u1")).toMatchObject({ name: "Agenda", config: { model: "faux" } });
    expect(await store.agents.get(agent.id, "outro-usuario")).toBeUndefined();
    expect(await store.runs.get(run.id, "outro-usuario")).toBeUndefined();
  });
});

describe("log da execucao", () => {
  const newRun = async () => (await store.enqueueRun({ userId: "u1", kind: "agent", payload: {} })).run;

  // Enfileirar ja registra `run.queued`, o seq 1: o que o teste grava vem depois.
  it("grava em ordem, com seq crescente por execucao, e le por cursor", async () => {
    const run = await newRun();
    const other = await newRun();

    await store.events.append(run.id, [{ type: "run.started", payload: { attempt: 1 } }]);
    await store.events.append(run.id, [
      { type: "routing.decision", payload: { destination: "agenda", confidence: 0.9 } },
      { type: "text", payload: { delta: "ola" } },
    ]);
    await store.events.append(other.id, [{ type: "run.started", payload: {} }]);

    const all = await store.events.read(run.id);
    expect(all.map((event) => [event.seq, event.type])).toEqual([
      [1, "run.queued"],
      [2, "run.started"],
      [3, "routing.decision"],
      [4, "text"],
    ]);
    expect(all[2]?.payload).toEqual({ destination: "agenda", confidence: 0.9 });

    const afterThird = await store.events.read(run.id, { afterSeq: 3 });
    expect(afterThird.map((event) => event.seq)).toEqual([4]);
    expect(await store.events.read(run.id, { afterSeq: 4 })).toEqual([]);
    expect((await store.events.read(other.id)).map((event) => event.seq)).toEqual([1, 2]);
  });

  it("o limite de uma leitura devolve as primeiras e o cursor continua dali", async () => {
    const run = await newRun();
    await store.events.append(run.id, [1, 2, 3, 4, 5].map((n) => ({ type: "n", payload: { n } })));

    const first = await store.events.read(run.id, { afterSeq: 1, limit: 2 });
    const next = await store.events.read(run.id, { afterSeq: first.at(-1)?.seq ?? 0, limit: 2 });

    expect(first.map((event) => event.seq)).toEqual([2, 3]);
    expect(next.map((event) => event.seq)).toEqual([4, 5]);
  });

  it("so o dono le o log pelo usuario", async () => {
    const run = await newRun();
    await store.events.append(run.id, [{ type: "run.started", payload: {} }]);

    expect(await store.events.read(run.id, { userId: "u1" })).toHaveLength(2);
    expect(await store.events.read(run.id, { userId: "u2" })).toEqual([]);
  });
});
