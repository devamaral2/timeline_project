import { RunFailedError } from "@repo/agents";
import { SqliteMachineGenerationRepository } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createAbandonedGenerationsFeature } from "./abandoned-generations";
import { type MachineModelInput, machineFetch } from "./machine-model";

/** O `fetch` que leva o pedido do pi ao computador, sobre o `agents.db` de verdade; o computador e simulado pelo repositorio. */
const USER = "ana";
const MACHINE = "00000000-0000-4000-8000-000000000001";

let temp: TempAgentsDatabase;
let generations: SqliteMachineGenerationRepository;
let lost: RunFailedError[];

beforeEach(() => {
  temp = openTempAgentsDatabase();
  generations = new SqliteMachineGenerationRepository(temp.database);
  lost = [];
});
afterEach(() => temp.cleanup());

const call = (signal?: AbortSignal, timing: MachineModelInput["timing"] = { readEveryMs: 5, claimMs: 2_000, lostMs: 2_000 }) =>
  machineFetch({
    generations,
    keys: { userId: USER, lost: (error) => { lost.push(error); return error; } },
    machineId: MACHINE,
    machineName: "mesa-linux",
    model: { id: "bonsai-2-4b", name: "Bonsai 2 4B" },
    timing,
  })("http://nao.existe/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer x" }, body: JSON.stringify({ model: "bonsai-2-4b", stream: true }), ...(signal ? { signal } : {}) });

/** O app: espera o pedido aparecer e o pega. */
async function claim(): Promise<string> {
  for (let tries = 0; tries < 400; tries += 1) {
    const [waiting] = await generations.waiting(USER, MACHINE);
    if (waiting) {
      expect(await generations.claim(USER, MACHINE, waiting.id)).toEqual({ modelId: "bonsai-2-4b", request: { model: "bonsai-2-4b", stream: true } });
      return waiting.id;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("nenhum pedido chegou ao computador");
}
const send = (id: string, output: Parameters<SqliteMachineGenerationRepository["append"]>[3]) => generations.append(USER, MACHINE, id, output);

describe("a chamada ao modelo do computador", () => {
  test("a resposta volta como o llama-server a escreveu, em ordem, e a linha some no fim", async () => {
    const asked = call();
    const id = await claim();
    await send(id, { seq: 0, text: "" });
    await send(id, { seq: 1, status: 200, text: "data: á" });
    const response = await asked;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const body = response.text();
    await send(id, { seq: 2, text: "b\n\n" });
    await send(id, { seq: 3, text: "data: [DONE]\n\n", done: true });
    expect(await body).toBe("data: áb\n\ndata: [DONE]\n\n");
    expect(await generations.progress(id, -1)).toBeUndefined();
    expect(lost).toEqual([]);
  });

  test("o erro do llama-server chega com o status dele", async () => {
    const asked = call();
    await send(await claim(), { seq: 0, status: 400, text: '{"error":{"type":"exceed_context_size_error"}}', done: true });
    const response = await asked;
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { type: "exceed_context_size_error" } });
  });

  test("ninguem pega: o computador esta desligado, e a execucao nao tenta de novo", async () => {
    await expect(call(undefined, { readEveryMs: 5, claimMs: 30, lostMs: 2_000 })).rejects.toThrow(/^machine_offline: O computador mesa-linux não respondeu/);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toBeInstanceOf(RunFailedError);
    expect(await generations.waiting(USER, MACHINE)).toEqual([]);
  });

  test("o computador some no meio, antes e depois do primeiro texto", async () => {
    const before = call(undefined, { readEveryMs: 5, claimMs: 2_000, lostMs: 40 });
    await claim();
    await expect(before).rejects.toThrow(/^machine_failed: O computador mesa-linux parou de responder/);

    const after = call(undefined, { readEveryMs: 5, claimMs: 2_000, lostMs: 40 });
    await send(await claim(), { seq: 0, status: 200, text: "data: a" });
    await expect((await after).text()).rejects.toThrow(/^machine_failed: /);
    expect(lost).toHaveLength(2);
  });

  test("o motivo do computador vira um texto que a pessoa le", async () => {
    const asked = call();
    await send(await claim(), { seq: 0, text: "", failure: "memory" });
    await expect(asked).rejects.toThrow("machine_failed: O computador ficou sem memória para abrir esse modelo.");
  });

  test("cancelar apaga o pedido, esteja ele na fila, lendo ou escrevendo", async () => {
    const queued = new AbortController();
    const waiting = call(queued.signal);
    queued.abort();
    await expect(waiting).rejects.toThrow();
    expect(await generations.waiting(USER, MACHINE)).toEqual([]);

    const reading = new AbortController();
    const asked = call(reading.signal);
    const id = await claim();
    reading.abort();
    await expect(asked).rejects.toThrow();
    expect(await send(id, { seq: 0, text: "a" })).toBe(false);

    const writing = new AbortController();
    const started = call(writing.signal);
    const second = await claim();
    await send(second, { seq: 0, status: 200, text: "a" });
    const body = (await started).text();
    writing.abort();
    await expect(body).rejects.toThrow();
    await expect.poll(() => send(second, { seq: 1, text: "b" })).toBe(false);
    expect(lost).toEqual([]);
  });

  test("enquanto espera, o worker diz que segue lendo, e o computador nao para no meio de uma resposta longa", async () => {
    let skew = 0;
    generations = new SqliteMachineGenerationRepository(temp.database, () => new Date(Date.now() + skew));
    const asked = call(undefined, { readEveryMs: 5, sayReadingEveryMs: 10, claimMs: 60_000, lostMs: 60_000 });
    const id = await claim();
    for (let seq = 0; seq < 4; seq += 1) {
      skew += 10_000;
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(await send(id, { seq, text: "" })).toBe(true);
    }
    await send(id, { seq: 4, status: 200, text: "fim", done: true });
    expect(await (await asked).text()).toBe("fim");
  });
});

test("a varredura apaga ao subir o que um worker que caiu deixou", async () => {
  const before = new SqliteMachineGenerationRepository(temp.database, () => new Date(Date.now() - 60_000));
  const left = await before.create({ userId: USER, machineId: MACHINE, modelId: "bonsai-2-4b", request: {} });
  const fresh = await generations.create({ userId: USER, machineId: MACHINE, modelId: "bonsai-2-4b", request: {} });

  const feature = createAbandonedGenerationsFeature({ store: { machineGenerations: generations }, logger: { log: () => undefined, warn: () => undefined } as never });
  feature.start();
  await feature.stop();

  expect(await generations.progress(left, -1)).toBeUndefined();
  expect(await generations.progress(fresh, -1)).toBeDefined();
});
