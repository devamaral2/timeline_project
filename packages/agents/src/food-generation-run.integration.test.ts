import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { createFoodGenerationRuns, FOOD_GENERATION_RUN_KIND, startFoodGenerationRun } from "./food-generation-run";
import { OpenRunLimitError } from "./open-run-limit";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;
beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

const food = { id: "art-1", userId: "u1", name: "Almoco", revision: 1, projectId: "p1", description: "arroz e feijao" };

describe("startFoodGenerationRun", () => {
  it("abre uma execucao food-generation do dono, na fila, com o que o alimento gravado tem", async () => {
    const { run, created } = await startFoodGenerationRun(store, food);

    expect(created).toBe(true);
    expect(run).toMatchObject({
      kind: FOOD_GENERATION_RUN_KIND,
      userId: "u1",
      projectId: "p1",
      status: "queued",
      conversationId: null,
      payload: { artifactId: "art-1", expectedRevision: 1, name: "Almoco", description: "arroz e feijao" },
    });
    expect(await store.jobs.forRun(run.id)).toMatchObject({ kind: "food-generation", dedupeKey: "art-1", concurrencyKey: null });
  });

  it("e idempotente por alimento: chamar de novo devolve a mesma execucao; outro alimento ou outro usuario e outra", async () => {
    const first = await startFoodGenerationRun(store, food);
    const again = await startFoodGenerationRun(store, { ...food, revision: 7 });
    const other = await startFoodGenerationRun(store, { ...food, id: "art-2" });
    const theirs = await startFoodGenerationRun(store, { ...food, userId: "u2" });

    expect(again).toMatchObject({ created: false, run: { id: first.run.id } });
    expect(new Set([first.run.id, other.run.id, theirs.run.id]).size).toBe(3);
    expect(await store.runs.list("u1", {})).toHaveLength(2);
  });

  it("sem projeto, a execucao fica no pessoal", async () => {
    const { run } = await startFoodGenerationRun(store, { ...food, projectId: null });
    expect(run.projectId).toBeNull();
  });

  it("o alimento que uma execucao criou tem o calculo na thread dela, no projeto dela", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1", projectId: "p9" });
    const { run: turn } = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "coma um ovo" } });

    const { run } = await startFoodGenerationRun(store, { ...food, projectId: null, createdByRunId: turn.id });

    expect(run).toMatchObject({ threadId: conversation.id, projectId: "p9" });
    // Sem origem (o alimento que a pessoa criou na tela), o calculo abre a propria thread.
    const alone = await startFoodGenerationRun(store, { ...food, id: "art-9" });
    expect(alone.run.threadId).toBe(alone.run.id);
  });

  it("a pessoa tem o teto proprio de 10 alimentos esperando os nutrientes; o 11o fica esperando uma vaga", async () => {
    for (let index = 0; index < 10; index += 1) {
      expect((await startFoodGenerationRun(store, { ...food, id: `art-${String(index)}` })).created).toBe(true);
    }
    await expect(startFoodGenerationRun(store, { ...food, id: "art-11" })).rejects.toThrow(OpenRunLimitError);
    const port = createFoodGenerationRuns(store);
    expect(await port.start({ ...food, id: "art-11" })).toEqual({ created: false, status: "waiting" });
    // Outra pessoa nao e afetada.
    expect((await startFoodGenerationRun(store, { ...food, userId: "u2", id: "art-11" })).created).toBe(true);

    const [job] = await store.jobs.claim(["food-generation"], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded", result: {} });

    expect(await port.start({ ...food, id: "art-11" })).toMatchObject({ created: true, status: "queued" });
  });
});
