import { type JobContext, type JobHandler, RunCancelledError, WorkerShutdownError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { Artifact, type FoodData } from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, pendingFoodData, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fixedPerson } from "../model-choice/testing";
import { createFoodGenerationHandler, FOOD_GENERATION_KIND } from "./food-generation";

/**
 * A geracao de nutrientes do alimento no worker, sobre `app.db` e `agents.db` de verdade e o modelo roteirizado do pi: a
 * descricao vira itens com calorias, totais e receita, gravados no artefato so se ele ainda e o que foi pedido.
 */
let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
let artifacts: SqliteArtifactRepository;

const USER = "u1";

beforeAll(async () => {
  app = await createSqliteTestContext();
  artifacts = new SqliteArtifactRepository(app.db);
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
  faux = await createFauxModel();
});
afterEach(() => temp.cleanup());

const MODEL_FOOD = {
  items: [
    { food: "Arroz branco", portion: "4 colheres", approximateWeightGrams: 100, caloriesKcal: 130, macronutrients: { carbohydratesGrams: 28, proteinsGrams: 2.5, totalFatGrams: 0.3, fiberGrams: 0.4 } },
    { food: "Feijao carioca", portion: "1 concha", approximateWeightGrams: 80, caloriesKcal: 70, macronutrients: { carbohydratesGrams: 12, proteinsGrams: 5, totalFatGrams: 0.5, fiberGrams: 5 } },
  ],
  recipe: {
    source: "model",
    servings: 1,
    prepTimeMinutes: 40,
    ingredients: [{ name: "Arroz", quantity: "100 g" }, { name: "Feijao", quantity: "80 g" }],
    steps: ["Cozinhe o arroz.", "Cozinhe o feijao."],
  },
};
const reply = (value: unknown = MODEL_FOOD) => faux.ai.fauxAssistantMessage(JSON.stringify(value));

async function pendingFood(description = "arroz e feijao", name = "Almoço") {
  return artifacts.save(Artifact.create({ userId: USER, type: "food", name, data: pendingFoodData(description) }));
}

interface Accepted {
  run: Awaited<ReturnType<AgentsStore["enqueueRun"]>>["run"];
  job: Awaited<ReturnType<AgentsStore["jobs"]["claim"]>>[number];
  fence: { jobId: string; fencingToken: number };
}

async function accept(food: Artifact, overrides: Record<string, unknown> = {}, maxAttempts?: number): Promise<Accepted> {
  const { run } = await store.enqueueRun({
    userId: USER,
    kind: FOOD_GENERATION_KIND,
    maxAttempts,
    payload: { artifactId: food.id, expectedRevision: food.revision, name: food.name, description: (food.data as FoodData).description, ...overrides },
  });
  const [job] = await store.jobs.claim([FOOD_GENERATION_KIND], 1);
  if (!job) throw new Error("no job claimed");
  return { run, job, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const agent = () => ({ provider: "teste", model: "faux", resolveModel: async () => faux });
const context = (accepted: Accepted, signal = new AbortController().signal): JobContext => ({ store, ...accepted, signal });
const handler = (extra: Partial<Parameters<typeof createFoodGenerationHandler>[0]> = {}): JobHandler =>
  createFoodGenerationHandler({ appDatabase: app.database, ...fixedPerson(agent()), ...extra });

const reload = async (food: Artifact) => {
  const row = (await app.query<{ data: string; revision: number; model: string | null }>("SELECT data, revision, model FROM artifacts WHERE id = $1", [food.id])).rows[0];
  if (!row) throw new Error("artifact vanished");
  return { data: JSON.parse(row.data) as FoodData, revision: row.revision, model: row.model ? (JSON.parse(row.model) as unknown) : null };
};
const updatesOf = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type);

describe("a descricao vira calorias, nutrientes e receita", () => {
  test("preenche o alimento pendente: itens, totais somados, receita, estimativa do modelo, e registra o artefato tocado", async () => {
    const food = await pendingFood();
    faux.faux.setResponses([reply()]);
    const accepted = await accept(food);

    const result = await handler()(context(accepted));

    const stored = await reload(food);
    expect(stored.revision).toBe(food.revision + 1);
    expect(stored.data).toMatchObject({
      description: "arroz e feijao",
      generation: { status: "completed" },
      nutritionSource: "model-estimate",
      totals: { totalCaloriesKcal: 200, totalProteinGrams: 7.5, totalCarbohydrateGrams: 40, totalFatGrams: 0.8, totalFiberGrams: 5.4 },
      recipe: { source: "model", servings: 1, prepTimeMinutes: 40, steps: ["Cozinhe o arroz.", "Cozinhe o feijao."] },
    });
    expect(stored.data.items.map((item) => [item.name, item.caloriesKcal])).toEqual([["Arroz branco", 130], ["Feijao carioca", 70]]);
    expect(new Set(stored.data.items.map((item) => item.id)).size).toBe(2);
    expect(result).toEqual({ outcome: "completed", artifactId: food.id });

    const [touched] = await updatesOf(accepted.run.id, "entity.touched");
    expect(touched?.payload).toEqual({ kind: "artifact", id: food.id, artifactType: "food", operation: "update", linkedTo: [] });
    expect(parseAgentRunUpdateData("entity.touched", touched?.payload)?.success).toBe(true);
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(1);
  });

  test("so a descricao do pedido vai ao modelo, como dado, e nao o resto do artefato", async () => {
    const food = await pendingFood("pizza de calabresa");
    const seen: string[] = [];
    faux.faux.setResponses([(context: unknown) => {
      seen.push(JSON.stringify(context));
      return reply();
    }]);

    await handler()(context(await accept(food)));

    expect(seen[0]).toContain("pizza de calabresa");
  });
});

describe("so grava no que foi pedido", () => {
  test.each([
    ["a revisao mudou", (food: Artifact) => ({ expectedRevision: food.revision + 1 })],
    ["a descricao mudou", () => ({ description: "outra coisa" })],
    ["o nome mudou", () => ({ name: "Jantar" })],
    ["o artefato nao e do usuario (ou nao existe)", () => ({ artifactId: "de-outro-usuario" })],
  ])("quando %s o alimento nao muda, o modelo nao e chamado e o resultado diz que foi pulado", async (_what, change) => {
    const food = await pendingFood();
    const accepted = await accept(food, change(food));
    faux.faux.setResponses([]);

    const result = await handler()(context(accepted));

    expect(result).toMatchObject({ outcome: "skipped" });
    expect(await reload(food)).toMatchObject({ revision: food.revision, data: { generation: { status: "pending" } } });
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(0);
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(0);
  });

  test("um alimento que o usuario editou durante a geracao nao e sobrescrito", async () => {
    const food = await pendingFood();
    const accepted = await accept(food);
    faux.faux.setResponses([
      async () => {
        await app.query("UPDATE artifacts SET revision = revision + 1 WHERE id = $1", [food.id]);
        return reply();
      },
    ]);

    const result = await handler()(context(accepted));

    expect(result).toMatchObject({ outcome: "skipped" });
    expect((await reload(food)).data.generation?.status).toBe("pending");
  });

  test("a repeticao depois de a escrita ter acontecido (o retry, o worker que retoma) termina como concluida sem chamar o modelo de novo", async () => {
    const food = await pendingFood();
    faux.faux.setResponses([reply()]);
    const accepted = await accept(food);
    await handler()(context(accepted));

    faux.faux.setResponses([]);
    const again = await handler()(context(accepted));

    expect(again).toEqual({ outcome: "completed", artifactId: food.id });
    expect((await reload(food)).revision).toBe(food.revision + 1);
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(1);
  });

  test("a queda depois da escrita e antes de registrar o artefato tocado: a retomada o registra uma vez, sem chamar o modelo", async () => {
    const food = await pendingFood();
    faux.faux.setResponses([reply()]);
    const accepted = await accept(food);
    let failing = true;
    const flakyLog = new Proxy(store.log, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property === "append") {
          return async (runId: string, entries: { type: string }[], fence?: unknown) => {
            if (failing && entries.some((entry) => entry.type === "entity.touched")) {
              failing = false;
              throw new Error("o agents.db caiu");
            }
            return (value as (...args: unknown[]) => Promise<unknown>).call(target, runId, entries, fence);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const flaky = new Proxy(store, { get: (target, property) => (property === "log" ? flakyLog : Reflect.get(target, property, target)) });

    await expect(handler()({ ...context(accepted), store: flaky })).rejects.toThrow("o agents.db caiu");
    expect((await reload(food)).data.generation?.status).toBe("completed");
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(0);

    faux.faux.setResponses([]);
    const again = await handler()(context(accepted));

    expect(again).toEqual({ outcome: "completed", artifactId: food.id });
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(1);
  });
});

describe("falhas", () => {
  test("a falha definitiva marca a geracao como falha, para o alimento nao ficar pendente (e travado para edicao) para sempre", async () => {
    const food = await pendingFood();
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("{}"), faux.ai.fauxAssistantMessage("{}")]);
    const accepted = await accept(food);

    await expect(handler()(context(accepted))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });

    expect(await reload(food)).toMatchObject({ revision: food.revision + 1, data: { generation: { status: "failed" }, items: [] } });
  });

  test("uma falha que ainda tem nova tentativa deixa o alimento pendente; na ultima tentativa ele falha", async () => {
    const retryable = async (maxAttempts: number) => {
      const food = await pendingFood(`prato ${maxAttempts}`);
      // Uma resposta sem receita aproveitavel: o modelo pode acertar na proxima.
      faux.faux.setResponses([reply({ items: MODEL_FOOD.items, recipe: { ...MODEL_FOOD.recipe, steps: [] } })]);
      const accepted = await accept(food, {}, maxAttempts);
      await expect(handler()(context(accepted))).rejects.toThrow();
      return reload(food);
    };

    expect((await retryable(3)).data.generation?.status).toBe("pending");
    expect((await retryable(1)).data.generation?.status).toBe("failed");
  });

  test("o cancelamento tambem fecha o alimento como falha, e a execucao termina cancelada", async () => {
    const food = await pendingFood();
    const controller = new AbortController();
    faux.faux.setResponses([() => {
      controller.abort(new RunCancelledError());
      return reply();
    }]);
    const accepted = await accept(food);

    await expect(handler()(context(accepted, controller.signal))).rejects.toBeInstanceOf(RunCancelledError);

    expect((await reload(food)).data.generation?.status).toBe("failed");
  });

  test("o worker que desliga nao toca no alimento: outro worker retoma a execucao", async () => {
    const food = await pendingFood();
    const controller = new AbortController();
    faux.faux.setResponses([() => (controller.abort(new WorkerShutdownError()), reply())]);
    const accepted = await accept(food, {}, 1);

    await expect(handler()(context(accepted, controller.signal))).rejects.toBeInstanceOf(WorkerShutdownError);

    expect(await reload(food)).toMatchObject({ revision: food.revision, data: { generation: { status: "pending" } } });
  });

  test("payload sem artefato falha sem chamar o modelo; sem modelo no ambiente o alimento falha dizendo o que falta", async () => {
    const food = await pendingFood();
    const invalid = await accept(food, { artifactId: "" });
    await expect(handler()(context(invalid))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });

    const other = await pendingFood("sopa");
    const accepted = await accept(other);
    await expect(createFoodGenerationHandler({ appDatabase: app.database, ...fixedPerson({}) })(context(accepted))).rejects.toMatchObject({
      name: "RunFailedError",
      message: expect.stringMatching(/^model_key_missing: /),
    });
    expect((await reload(other)).data.generation?.status).toBe("failed");
  });
});
