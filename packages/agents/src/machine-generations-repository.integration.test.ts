import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteMachineGenerationRepository } from "./machine-generations-repository";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing";

const ANA = "ana";
const MACHINE = "00000000-0000-4000-8000-000000000001";
const OTHER_MACHINE = "00000000-0000-4000-8000-000000000002";

let temp: TempAgentsDatabase;
let now: Date;
let generations: SqliteMachineGenerationRepository;
const ask = (over: Partial<{ userId: string; machineId: string }> = {}) =>
  generations.create({ userId: ANA, machineId: MACHINE, modelId: "bonsai-2-4b", request: { messages: [{ role: "user", content: "oi" }] }, ...over });

beforeEach(() => {
  temp = openTempAgentsDatabase();
  now = new Date("2027-01-01T12:00:00.000Z");
  generations = new SqliteMachineGenerationRepository(temp.database, () => now);
});
afterEach(() => temp.cleanup());

describe("a fila do computador", () => {
  it("espera ate ser pega, entrega o pedido inteiro uma vez so e mostra o que volta em ordem", async () => {
    const id = await ask();
    expect(await generations.waiting(ANA, MACHINE)).toEqual([{ id, modelId: "bonsai-2-4b" }]);
    expect(await generations.progress(id, -1)).toMatchObject({ state: "pending", seenAt: null, chunks: [] });

    expect(await generations.claim(ANA, MACHINE, id)).toEqual({ modelId: "bonsai-2-4b", request: { messages: [{ role: "user", content: "oi" }] } });
    expect(await generations.claim(ANA, MACHINE, id)).toBeUndefined();
    expect(await generations.waiting(ANA, MACHINE)).toEqual([]);

    await generations.append(ANA, MACHINE, id, { seq: 0, status: 200, text: "a" });
    await generations.append(ANA, MACHINE, id, { seq: 1, text: "b", done: true });
    expect(await generations.progress(id, -1)).toEqual({ state: "done", status: 200, failure: null, seenAt: now, chunks: [{ seq: 0, text: "a" }, { seq: 1, text: "b" }] });
    expect((await generations.progress(id, 0))?.chunks).toEqual([{ seq: 1, text: "b" }]);
  });

  it("reenviar o mesmo pedaco nao o repete, e o sinal de vida so renova a hora", async () => {
    const id = await ask();
    await generations.claim(ANA, MACHINE, id);
    await generations.append(ANA, MACHINE, id, { seq: 0, text: "a" });
    now = new Date(now.getTime() + 5_000);
    expect(await generations.append(ANA, MACHINE, id, { seq: 0, text: "a" })).toBe(true);
    expect(await generations.append(ANA, MACHINE, id, { seq: 1, text: "" })).toBe(true);
    expect(await generations.progress(id, -1)).toMatchObject({ seenAt: now, chunks: [{ seq: 0, text: "a" }] });
  });

  it("ninguem mais espera: antes de pegar, depois do fim, depois de falhar e depois de apagada", async () => {
    const id = await ask();
    expect(await generations.append(ANA, MACHINE, id, { seq: 0, text: "cedo" })).toBe(false);
    await generations.claim(ANA, MACHINE, id);
    await generations.append(ANA, MACHINE, id, { seq: 0, text: "", failure: "memory" });
    expect(await generations.progress(id, -1)).toMatchObject({ state: "failed", failure: "memory" });
    expect(await generations.append(ANA, MACHINE, id, { seq: 1, text: "tarde" })).toBe(false);

    const removed = await ask();
    await generations.claim(ANA, MACHINE, removed);
    await generations.append(ANA, MACHINE, removed, { seq: 0, text: "a" });
    await generations.remove(removed);
    expect(await generations.append(ANA, MACHINE, removed, { seq: 1, text: "b" })).toBe(false);
    expect(await generations.progress(removed, -1)).toBeUndefined();
  });

  it("outra pessoa e outro computador nao veem, nao pegam e nao escrevem", async () => {
    const id = await ask();
    for (const [userId, machineId] of [["bia", MACHINE], [ANA, OTHER_MACHINE]] as const) {
      expect(await generations.waiting(userId, machineId)).toEqual([]);
      expect(await generations.claim(userId, machineId, id)).toBeUndefined();
    }
    await generations.claim(ANA, MACHINE, id);
    expect(await generations.append("bia", MACHINE, id, { seq: 0, text: "x" })).toBe(false);
    expect(await generations.append(ANA, OTHER_MACHINE, id, { seq: 0, text: "x" })).toBe(false);
    expect((await generations.progress(id, -1))?.chunks).toEqual([]);
  });

  it("o worker que caiu nao espera mais: nada se entrega nem se grava, e a linha sai; a de quem segue lendo fica", async () => {
    const [waiting, running, alive] = [await ask(), await ask(), await ask()];
    await generations.claim(ANA, MACHINE, running);
    await generations.claim(ANA, MACHINE, alive);
    for (let seconds = 0; seconds < 20; seconds += 5) {
      now = new Date(now.getTime() + 5_000);
      await generations.reading(alive);
    }

    expect(await generations.waiting(ANA, MACHINE)).toEqual([]);
    expect(await generations.claim(ANA, MACHINE, waiting)).toBeUndefined();
    expect(await generations.append(ANA, MACHINE, running, { seq: 0, text: "a" })).toBe(false);
    expect(await generations.append(ANA, MACHINE, alive, { seq: 0, text: "a" })).toBe(true);

    await generations.removeAbandoned();
    expect(await generations.progress(waiting, -1)).toBeUndefined();
    expect(await generations.progress(running, -1)).toBeUndefined();
    expect(await generations.progress(alive, -1)).toMatchObject({ state: "running", chunks: [{ seq: 0, text: "a" }] });
  });
});
