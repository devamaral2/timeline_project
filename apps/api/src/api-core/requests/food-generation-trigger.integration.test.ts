import { Artifact } from "@repo/domain";
import { pendingFoodData } from "@repo/domain/testing";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { pendingFoodOf, startFoodGenerationRun } from "./food-generation-trigger";
import { StandaloneCreationKit } from "./testing/standalone-creation-kit";

/** O gatilho da geracao dos nutrientes sobre um `agents.db` de verdade: o que o worker encontra la. */
let kit: StandaloneCreationKit;
beforeEach(() => {
  kit = new StandaloneCreationKit();
});
afterEach(() => kit.close());

const pending = (overrides: Partial<Parameters<typeof Artifact.create>[0]> = {}) =>
  Artifact.create({ userId: "u1", type: "food", name: "Almoço", data: pendingFoodData("arroz e feijao"), ...overrides });

describe("pendingFoodOf", () => {
  test("o alimento pendente de um usuario vira o que a geracao precisa; o resto nao", () => {
    const food = pending();
    expect(pendingFoodOf(food)).toEqual({
      id: food.id, userId: "u1", name: "Almoço", revision: food.revision, projectId: food.projectId, description: "arroz e feijao",
    });
    expect(pendingFoodOf({ ...food, type: "sleep" } as never)).toBeUndefined();
    expect(pendingFoodOf({ ...food, data: { ...(food.data as object), generation: { status: "completed" } } } as never)).toBeUndefined();
    expect(pendingFoodOf({ ...food, userId: undefined } as never)).toBeUndefined();
  });
});

describe("startFoodGenerationRun", () => {
  test("abre uma execucao food-generation do dono com o que o pedido viu, na fila, sem chave de concorrencia", async () => {
    const food = pending();
    const id = await startFoodGenerationRun(kit.runtime, pendingFoodOf(food) ?? (() => { throw new Error("pendente"); })());

    expect(await kit.store.runs.get(id)).toMatchObject({
      kind: "food-generation", userId: "u1", status: "queued", conversationId: null,
      payload: { artifactId: food.id, expectedRevision: food.revision, name: "Almoço", description: "arroz e feijao" },
    });
    expect(await kit.store.jobs.forRun(id)).toMatchObject({ kind: "food-generation", dedupeKey: food.id, concurrencyKey: null });
  });

  test("e idempotente por alimento: chamar de novo (retomada, varredura) devolve a mesma execucao", async () => {
    const food = pendingFoodOf(pending()) ?? (() => { throw new Error("pendente"); })();

    const first = await startFoodGenerationRun(kit.runtime, food);
    const again = await startFoodGenerationRun(kit.runtime, food);
    const other = await startFoodGenerationRun(kit.runtime, { ...food, id: "outro", userId: "u1" });

    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(await kit.store.runs.list("u1", {})).toHaveLength(2);
  });

  test("a mesma chave de outro usuario e outra execucao", async () => {
    const food = pendingFoodOf(pending()) ?? (() => { throw new Error("pendente"); })();
    const mine = await startFoodGenerationRun(kit.runtime, food);
    const theirs = await startFoodGenerationRun(kit.runtime, { ...food, userId: "u2" });
    expect(theirs).not.toBe(mine);
  });

  test("o pedido aparece como o pedido de alimento, na fila, e o cancelamento por ele e recusado (veja o 409 em test/agent-runs)", async () => {
    const id = await startFoodGenerationRun(kit.runtime, pendingFoodOf(pending()) ?? (() => { throw new Error("pendente"); })());

    const found = await kit.readModel.get("u1", id);
    if (!found.found) throw new Error("o alimento devia existir como pedido");
    expect(found.request).toMatchObject({ kind: "request", route: "food", status: "queued", text: "Almoço" });
  });
});
