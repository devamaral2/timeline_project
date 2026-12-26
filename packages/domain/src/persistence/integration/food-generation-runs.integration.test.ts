import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { Artifact, type FoodGenerationRunsPort, type PendingFood } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository, insertArtifact } from "../artifacts/repositories/sqlite-artifact.repository";
import { useFoodGenerationRuns } from "../artifacts/repositories/food-generation";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { USER, foodArtifact, pendingFoodData, referenceTask } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * O gatilho da geracao dos nutrientes (S14b da #354): todo alimento que nasce `pending` pede uma execucao `food-generation`
 * DEPOIS que a transacao que o gravou confirmou, qualquer que seja o caminho de escrita. A porta e a do banco: o que a
 * implementa (API ou worker) enfileira no `agents.db`.
 */
describe("o alimento pendente pede a execucao food-generation depois do commit", () => {
  let ctx: SqliteTestContext;
  let artifacts: SqliteArtifactRepository;
  let tasks: SqliteTaskRepository;
  let writer: SqliteEntityBatchWriter;
  const started: PendingFood[] = [];
  const failures: unknown[] = [];
  let behavior: (food: PendingFood) => Promise<void> = async () => undefined;

  const runs: FoodGenerationRunsPort = {
    async start(food) {
      await behavior(food);
      started.push(food);
      return { created: true };
    },
  };

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    artifacts = new SqliteArtifactRepository(ctx.db);
    tasks = new SqliteTaskRepository(ctx.db);
    writer = new SqliteEntityBatchWriter(ctx.db);
    useFoodGenerationRuns(ctx.db, runs, (error) => failures.push(error));
  }, 60000);

  beforeEach(async () => {
    await ctx.reset();
    started.length = 0;
    failures.length = 0;
    behavior = async () => undefined;
  });

  afterAll(async () => {
    await ctx?.stop();
  });

  const pendingFood = (extra: Partial<Parameters<typeof Artifact.create>[0]> = {}) =>
    Artifact.create({ userId: USER, type: "food", name: "Feijoada", data: pendingFoodData("feijoada completa"), ...extra });

  test("salvar o alimento pelo repositorio abre uma execucao, com o que a gravacao confirmou", async () => {
    const food = pendingFood();
    await artifacts.save(food);

    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ id: food.id, userId: USER, name: "Feijoada", revision: 1, description: "feijoada completa" });
    // O projeto e o que a gravacao deu (o pessoal), nao o que a entidade em memoria trazia.
    expect(started[0].projectId).toEqual(expect.any(String));
  });

  test("o alimento com os nutrientes, o global e o que nao e alimento nao abrem nada", async () => {
    await artifacts.save(foodArtifact(USER, "Marmita", 500));
    await artifacts.save(Artifact.create({ type: "food", name: "Global pendente", data: pendingFoodData("sem dono") }));
    await artifacts.save(Artifact.create({ userId: USER, data: { body: "nota" } }));

    expect(started).toEqual([]);
  });

  test("a transacao que desfaz nao abre execucao", async () => {
    const food = pendingFood();
    await expect(
      ctx.db.transaction(async (tx) => {
        await insertArtifact(tx, food);
        throw new Error("desfaz");
      }),
    ).rejects.toThrow("desfaz");

    expect(started).toEqual([]);
  });

  test("o alimento que nasce com uma tarefa (repositorio de tarefas) abre a execucao", async () => {
    const food = pendingFood();
    const meal = referenceTask(USER, "Almoco", "2026-11-10T15:00:00Z", {
      kind: "meal",
      artifactLinks: [{ artifactId: food.id, relation: "creates", fromRecurrence: false }],
    });

    await tasks.save(meal, { created: [food] });

    expect(started.map((each) => each.id)).toEqual([food.id]);
  });

  test("o lote do agente abre a execucao com a revisao e o projeto que o commit deixou (o alimento herda o projeto da tarefa)", async () => {
    const food = pendingFood({ idempotencyKey: "call-1:food" });
    const meal = referenceTask(USER, "Almoco", "2026-11-10T15:00:00Z", {
      kind: "meal",
      idempotencyKey: "call-1:task",
      artifactLinks: [{ artifactId: food.id, relation: "creates", fromRecurrence: false }],
    });

    await writer.commit({ userId: USER, origin: "person" as const, tasks: [{ op: "create", entity: meal }], artifacts: [{ op: "create", entity: food }] });

    const [row] = (await ctx.query<{ revision: number; project_id: string }>("SELECT revision, project_id FROM artifacts WHERE id = $1", [food.id])).rows;
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ id: food.id, revision: row.revision, projectId: row.project_id });
  });

  test("o lote reenviado pede de novo (a porta e idempotente por alimento): a queda entre o commit e o pedido se repara", async () => {
    const batch = () => {
      const food = pendingFood({ id: "01KDVDNB0000000000000000AA", idempotencyKey: "call-2:food" });
      const meal = referenceTask(USER, "Almoco", "2026-11-10T15:00:00Z", {
        kind: "meal",
        idempotencyKey: "call-2:task",
        artifactLinks: [{ artifactId: food.id, relation: "creates", fromRecurrence: false }],
      });
      return { userId: USER, origin: "person" as const, tasks: [{ op: "create" as const, entity: meal }], artifacts: [{ op: "create" as const, entity: food }] };
    };
    behavior = async () => {
      throw new Error("agents.db fora do ar");
    };
    await writer.commit(batch());
    expect(started).toEqual([]);
    expect(failures).toHaveLength(1);

    behavior = async () => undefined;
    const replay = await writer.commit(batch());

    expect(replay.replayed).toBeDefined();
    expect(started.map((each) => each.name)).toEqual(["Feijoada"]);
  });

  test("a chave de idempotencia repetida no repositorio tambem pede de novo", async () => {
    await artifacts.save(pendingFood({ idempotencyKey: "k-1" }));
    await artifacts.save(pendingFood({ idempotencyKey: "k-1" }));

    expect(started).toHaveLength(2);
    expect(new Set(started.map((each) => each.id)).size).toBe(1);
  });

  test("o pedido que falha nao desfaz a gravacao nem falha a escrita: o erro vai a quem foi registrado, e a varredura repara", async () => {
    behavior = async () => {
      throw new Error("agents.db fora do ar");
    };
    const food = pendingFood();

    const result = await artifacts.save(food);

    expect(result.id).toBe(food.id);
    expect(await artifacts.findById(food.id)).not.toBeNull();
    expect(failures).toHaveLength(1);
    expect(String(failures[0])).toContain("agents.db fora do ar");
  });

  test("o alimento que ja nao esta pendente no commit (outra escrita o completou) nao abre execucao", async () => {
    behavior = async () => undefined;
    const food = pendingFood();
    const spy = vi.spyOn(runs, "start");
    await ctx.db.transaction(async (tx) => {
      await insertArtifact(tx, food);
      await tx.execute(sql`UPDATE artifacts SET data = json_set(data, '$.generation.status', 'completed') WHERE id = ${food.id}`);
    });

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test("um banco sem porta registrada segue gravando (a varredura cobre)", async () => {
    const other = await createSqliteTestContext();
    try {
      await new SqliteArtifactRepository(other.db).save(pendingFood());
      expect(started).toEqual([]);
    } finally {
      await other.stop();
    }
  });
});
