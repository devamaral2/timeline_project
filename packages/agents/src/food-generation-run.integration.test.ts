import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { FOOD_GENERATION_RUN_KIND, startFoodGenerationRun } from "./food-generation-run";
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
});
