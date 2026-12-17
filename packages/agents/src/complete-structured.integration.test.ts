import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentsStore } from "./agents-store";
import { completeStructured } from "./complete-structured";
import { LeaseLostError } from "./errors";
import type { Api, Model } from "./pi";
import { createFauxModel } from "./testing/faux";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

const Answer = z.object({ destination: z.string() });

async function startRun() {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: {} });
  const [job] = await store.jobs.claim(["agent"], 1);
  if (!job) throw new Error("no job");
  return { run, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

describe("completeStructured com uma execucao", () => {
  it("grava uma atualizacao usage por chamada ao modelo, com provedor, modelo, tokens e custo", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const priced = { ...model, cost: { input: 2, output: 10, cacheRead: 0, cacheWrite: 0 } } as Model<Api>;
    faux.setResponses([ai.fauxAssistantMessage("sem json"), ai.fauxAssistantMessage('{"destination":"agenda"}')]);

    const result = await completeStructured({
      model: { model: priced, streamFn },
      system: "x",
      messages: [{ role: "user", content: "marque dentista" }],
      schema: Answer,
      run: { store, runId: run.id, fence },
    });

    const usages = (await store.log.read(run.id)).filter((entry) => entry.type === "usage");
    expect(usages).toHaveLength(2);
    const payloads = usages.map((entry) => entry.payload as Record<string, unknown>);
    for (const [index, payload] of payloads.entries()) {
      expect(Object.keys(payload).sort()).toEqual([
        "cacheReadTokens",
        "cacheWriteTokens",
        "costUsd",
        "inputTokens",
        "model",
        "outputTokens",
        "provider",
        "round",
      ]);
      expect(payload.provider).toBe(priced.provider);
      expect(payload.model).toBe(priced.id);
      expect(payload.round).toBe(index + 1);
    }
    const inputTokens = payloads.reduce((sum, payload) => sum + (payload.inputTokens as number), 0);
    const outputTokens = payloads.reduce((sum, payload) => sum + (payload.outputTokens as number), 0);
    const costUsd = payloads.reduce((sum, payload) => sum + (payload.costUsd as number), 0);
    expect(inputTokens).toBe(result.usage.input + result.usage.cacheRead + result.usage.cacheWrite);
    expect(outputTokens).toBe(result.usage.output);
    expect(costUsd).toBeCloseTo((result.usage.input * 2 + result.usage.cacheRead * 0 + outputTokens * 10) / 1_000_000, 10);
  });

  it("sem a execucao nada e gravado, e um worker que perdeu o lease nao grava nem recebe a resposta", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage('{"destination":"a"}'), ai.fauxAssistantMessage('{"destination":"a"}')]);
    const call = (extra: object) =>
      completeStructured({ model: { model, streamFn }, system: "x", messages: [{ role: "user", content: "y" }], schema: Answer, ...extra });

    await call({});
    expect((await store.log.read(run.id)).some((entry) => entry.type === "usage")).toBe(false);

    await expect(call({ run: { store, runId: run.id, fence: { ...fence, fencingToken: fence.fencingToken + 1 } } })).rejects.toBeInstanceOf(
      LeaseLostError,
    );
    expect((await store.log.read(run.id)).some((entry) => entry.type === "usage")).toBe(false);
  });
});
