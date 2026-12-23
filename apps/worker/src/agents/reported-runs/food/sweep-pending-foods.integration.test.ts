import { AgentsStore, createFoodGenerationRuns } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { Artifact } from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, foodArtifact, pendingFoodData, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { PENDING_FOOD_GRACE_MS, SweepPendingFoodsUseCase } from "./sweep-pending-foods";

/**
 * A janela de queda do gatilho da geracao dos nutrientes (S14b): o alimento gravado e a execucao `food-generation` nao nascem
 * na mesma transacao (o commit vem antes, D11), e uma queda entre os dois deixa o alimento `pending` sem ninguem calculando.
 * A varredura do worker abre a execucao que falta, uma vez, e nao toca no que ja tem a sua.
 */
let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let artifacts: SqliteArtifactRepository;
let clock: number;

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
  clock = Date.now();
});
afterEach(() => temp.cleanup());

const sweeper = (limit?: number) =>
  new SweepPendingFoodsUseCase({ foods: artifacts, runs: createFoodGenerationRuns(store), clock: () => new Date(clock), ...(limit ? { pageSize: limit } : {}) });
const pending = (name: string, userId = "u1") => artifacts.save(Artifact.create({ userId, type: "food", name, data: pendingFoodData(`${name} com arroz`) }));
const runs = async (userId = "u1") => (await store.runs.list(userId, { kind: "food-generation", limit: 100 })).sort((a, b) => a.id.localeCompare(b.id));
const later = (ms: number) => {
  clock += ms;
};

describe("a varredura dos alimentos pendentes sem execucao", () => {
  test("abre a execucao do alimento que ficou sem ela (a queda entre o commit e o pedido), uma vez", async () => {
    const food = await pending("Almoco");
    later(PENDING_FOOD_GRACE_MS + 1_000);

    const first = await sweeper().execute();
    const second = await sweeper().execute();

    expect(first).toEqual({ started: 1, existing: 0, failed: 0 });
    expect(second).toEqual({ started: 0, existing: 1, failed: 0 });
    const [run] = await runs();
    expect(run).toMatchObject({ kind: "food-generation", status: "queued", userId: "u1", payload: { artifactId: food.id, expectedRevision: 1, name: "Almoco" } });
    expect(await store.runs.list("u1", {})).toHaveLength(1);
  });

  test("respeita a carencia: o alimento gravado agora ainda pertence a abertura direta depois do commit", async () => {
    await pending("Almoco");

    expect(await sweeper().execute()).toEqual({ started: 0, existing: 0, failed: 0 });
    expect(await runs()).toEqual([]);
  });

  test("nao toca no alimento que ja tem a sua execucao nem no que ja tem os nutrientes", async () => {
    const food = await pending("Almoco");
    await createFoodGenerationRuns(store).start({ id: food.id, userId: "u1", name: "Almoco", revision: 1, description: "Almoco com arroz" });
    await artifacts.save(foodArtifact("u1", "Pronto", 400));
    later(PENDING_FOOD_GRACE_MS + 1_000);

    expect(await sweeper().execute()).toEqual({ started: 0, existing: 1, failed: 0 });
    expect(await runs()).toHaveLength(1);
  });

  test("varre todas as paginas e todos os usuarios, e cada alimento ganha exatamente uma execucao", async () => {
    for (const name of ["A", "B", "C", "D", "E"]) await pending(name, name < "C" ? "u1" : "u2");
    later(PENDING_FOOD_GRACE_MS + 1_000);

    expect(await sweeper(2).execute()).toEqual({ started: 5, existing: 0, failed: 0 });
    expect(await sweeper(2).execute()).toEqual({ started: 0, existing: 5, failed: 0 });
    expect(await runs("u1")).toHaveLength(2);
    expect(await runs("u2")).toHaveLength(3);
  });

  test("no teto de 10 alimentos esperando os nutrientes, o 11o fica pending e a proxima varredura o pega quando abre vaga", async () => {
    for (let index = 0; index < 11; index += 1) await pending(`Comida ${String(index).padStart(2, "0")}`);
    later(PENDING_FOOD_GRACE_MS + 1_000);

    expect(await sweeper().execute()).toEqual({ started: 10, existing: 0, failed: 0 });
    expect(await runs()).toHaveLength(10);

    const [job] = await store.jobs.claim(["food-generation"], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded", result: {} });

    expect(await sweeper().execute()).toEqual({ started: 1, existing: 10, failed: 0 });
    expect(await runs()).toHaveLength(11);
  });

  test("o alimento cuja execucao terminou falha ou cancelada sem fechar o alimento fica falho, e nao pendente para sempre", async () => {
    const food = await pending("Almoco");
    const other = await pending("Jantar");
    await createFoodGenerationRuns(store).start({ id: food.id, userId: "u1", name: "Almoco", revision: 1, description: "Almoco com arroz" });
    // O lease venceu na ultima tentativa: a execucao falhou sem o handler fechar o alimento.
    const [job] = await store.jobs.claim(["food-generation"], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "failed", error: "Worker lease expired", retryable: false });
    const live = await createFoodGenerationRuns(store).start({ id: other.id, userId: "u1", name: "Jantar", revision: 1, description: "Jantar com arroz" });
    expect(live.created).toBe(true);
    later(PENDING_FOOD_GRACE_MS + 1_000);

    const result = await sweeper().execute();

    expect(result).toEqual({ started: 0, existing: 2, failed: 1 });
    expect((await artifacts.findById(food.id))?.data).toMatchObject({ generation: { status: "failed" } });
    expect((await artifacts.findById(other.id))?.data).toMatchObject({ generation: { status: "pending" } });
    expect(await sweeper().execute()).toEqual({ started: 0, existing: 1, failed: 0 });
    expect(await runs()).toHaveLength(2);
  });
});
