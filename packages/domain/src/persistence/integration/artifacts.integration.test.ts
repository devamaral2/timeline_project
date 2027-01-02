import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  Artifact,
  ArtifactNotFoundError,
  ArtifactOwnershipError,
  ArtifactRevisionConflictError,
  ArtifactValidationError,
  type ArtifactLink,
  type FoodData,
  type WorkoutCode,
} from "../..";
import type { FoodGenerationPayload } from "../../ports";
import { SqliteWorkoutCatalog } from "../artifacts/sqlite-workout.catalog";
import { SqliteArtifactTaskLinkQuery } from "../artifacts/queries/sqlite-artifact-task-link.query";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import {
  GLOBAL_WORKOUT_ID,
  OTHER_USER,
  USER,
  at,
  countRows,
  foodArtifact,
  foodData,
  pendingFoodData,
  referenceTask,
  selectRows,
  textArtifact,
  trackedTask,
} from "../../testing/fixtures";
import { sql } from "@repo/sqlite";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

const link = (artifactId: string, relation: ArtifactLink["relation"] = "uses"): ArtifactLink => ({
  artifactId,
  relation,
  fromRecurrence: false,
});

/** O que o calculo devolve: os nutrientes, a receita e a geracao concluida. */
function generatedFood(description: string, status: "completed" | "failed" = "completed"): FoodData {
  return foodData(640, {
    description,
    generation: { status },
    nutritionSource: "model-estimate",
    recipe: { source: "model", ingredients: [{ name: "feijao preto", quantity: "300 g" }], steps: ["Cozinhar tudo junto."] },
  });
}

describe("SqliteArtifactRepository (SQLite)", () => {
  let ctx: SqliteTestContext;
  let artifacts: SqliteArtifactRepository;
  let tasks: SqliteTaskRepository;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    artifacts = new SqliteArtifactRepository(ctx.db);
    tasks = new SqliteTaskRepository(ctx.db);
  }, 60000);

  beforeEach(async () => {
    await ctx.reset();
  });

  afterAll(async () => {
    await ctx?.stop();
  });

  async function saved(artifact: Artifact): Promise<Artifact> {
    await artifacts.save(artifact);
    return artifact;
  }

  async function found(artifactId: string): Promise<Artifact> {
    const artifact = await artifacts.findById(artifactId);
    if (!artifact) throw new Error(`Artefato ${artifactId} nao foi encontrado`);
    return artifact;
  }

  describe("gravar e ler de volta", () => {
    test("texto volta com o nome tirado da primeira linha, as tags e a revisao 1", async () => {
      const note = await saved(textArtifact(USER, "Lista do mercado\n- arroz\n- feijao", ["Casa", "compras"]));

      const read = await found(note.id);

      expect(read).toMatchObject({
        id: note.id,
        userId: USER,
        name: "Lista do mercado",
        type: "text",
        schemaVersion: 1,
        derived: false,
        revision: 1,
        isGlobal: false,
      });
      expect(read.data).toEqual({ body: "Lista do mercado\n- arroz\n- feijao" });
      expect([...read.tags].sort()).toEqual(["casa", "compras"]);
    });

    test.each(["news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page"] as const)("%s grava e volta com o tipo e o corpo, como o texto", async (type) => {
      const artifact = await saved(Artifact.create({ userId: USER, type, data: { body: "Titulo do dia\n\ncorpo em markdown" }, tags: ["leitura"] }));

      const read = await found(artifact.id);

      expect(read).toMatchObject({ id: artifact.id, userId: USER, name: "Titulo do dia", type, schemaVersion: 1, revision: 1, isGlobal: false });
      expect(read.data).toEqual({ body: "Titulo do dia\n\ncorpo em markdown" });
      expect((await artifacts.listByUserId(USER)).map((item) => item.id)).toContain(artifact.id);
    });

    test("a IA que escreveu volta na leitura, sobrevive a edicao e fica de fora no que uma pessoa fez", async () => {
      const writer = { provider: "openrouter", model: "google/gemini-4-neon" } as const;
      const signed = await saved(textArtifact(USER, "Do chat").writtenBy(writer));
      const manual = await saved(textArtifact(USER, "A mao"));

      expect((await found(signed.id)).model).toEqual(writer);
      expect((await found(manual.id)).model).toBeUndefined();

      const read = await found(signed.id);
      await artifacts.update(read.revise({ data: { body: "Editado por uma pessoa" } }), USER, read.revision);
      expect((await found(signed.id)).model).toEqual(writer);
    });

    test("o sono guarda a noite detalhada e a noite antiga segue valida", async () => {
      const night = {
        trackedSleepTime: 437, score: 82, bedtime: "01:44", wakeTime: "05:01", deepMinutes: 80, lightMinutes: 240, remMinutes: 90,
        awakeMinutes: 27, restingHeartRateBpm: 52, awakenings: 0,
      };
      const detailed = await saved(Artifact.create({ userId: USER, type: "sleep", data: night }));
      const legacy = await saved(Artifact.create({ userId: USER, type: "sleep", data: { trackedSleepTime: 400, score: 70 } }));

      expect((await found(detailed.id)).data).toEqual(night);
      expect((await found(legacy.id)).data).toEqual({ trackedSleepTime: 400, score: 70 });

      const read = await found(legacy.id);
      await artifacts.update(read.revise({ data: night }), USER, read.revision);
      expect((await found(legacy.id)).data).toEqual(night);
    });

    test("alimento, sono e treino voltam com a data do tipo", async () => {
      const food = await saved(foodArtifact(USER, "Marmita", 520));
      const sleep = await saved(Artifact.create({ userId: USER, type: "sleep", data: { trackedSleepTime: 430, score: 82 } }));
      const training = await saved(
        Artifact.create({
          userId: USER,
          type: "training",
          data: {
            workouts: [{ workoutCode: "running", workoutName: "Corrida", calories: 300, duration: 30, pace: 6, distance: 5 }],
            caloriesBurned: 300,
          },
        }),
      );

      expect((await found(food.id)).data).toEqual(foodData(520));
      expect(await found(sleep.id)).toMatchObject({ name: "Sono", data: { trackedSleepTime: 430, score: 82 } });
      expect(await found(training.id)).toMatchObject({ name: "Treino", data: training.data });
    });

    test("findByIds deixa de fora os ids ausentes e os artefatos apagados", async () => {
      const kept = await saved(textArtifact(USER, "fica"));
      const removed = await saved(textArtifact(USER, "sai"));
      await artifacts.delete(removed.id, USER);

      const read = await artifacts.findByIds([removed.id, kept.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV"]);

      expect(read.map((artifact) => artifact.id)).toEqual([kept.id]);
      expect(await artifacts.findByIds([])).toEqual([]);
    });
  });

  describe("editar e apagar", () => {
    test("grava o conteudo novo, troca as tags e incrementa a revisao", async () => {
      const note = await saved(textArtifact(USER, "rascunho", ["casa"]));

      await artifacts.update(note.revise({ name: "Versao final", data: { body: "pronto" }, tags: ["trabalho"] }), USER, 1);

      const read = await found(note.id);
      expect(read).toMatchObject({ name: "Versao final", data: { body: "pronto" }, tags: ["trabalho"], revision: 2 });
      expect(await countRows(ctx.db, "artifact_tags", "artifact_id = $1", [note.id])).toBe(1);
    });

    test("trocar o tipo grava a data do tipo novo", async () => {
      const note = await saved(textArtifact(USER, "dormi bem"));

      await artifacts.update(note.revise({ type: "sleep", data: { trackedSleepTime: 480, score: 90 } }), USER, 1);

      expect(await found(note.id)).toMatchObject({ type: "sleep", data: { trackedSleepTime: 480, score: 90 } });
    });

    test("revisao desatualizada e conflito", async () => {
      const note = await saved(textArtifact(USER, "rascunho"));
      await artifacts.update(note.revise({ data: { body: "primeira edicao" } }), USER, 1);

      await expect(artifacts.update(note.revise({ data: { body: "edicao atrasada" } }), USER, 1)).rejects.toThrow(
        ArtifactRevisionConflictError,
      );
      expect((await found(note.id)).data).toEqual({ body: "primeira edicao" });
    });

    test("outro usuario nao edita nem apaga", async () => {
      const note = await saved(textArtifact(USER, "meu", ["casa"]));

      await expect(artifacts.update(note.revise({ data: { body: "invadido" } }), OTHER_USER, 1)).rejects.toThrow(
        ArtifactOwnershipError,
      );
      await expect(artifacts.delete(note.id, OTHER_USER)).rejects.toThrow(ArtifactOwnershipError);

      expect(await found(note.id)).toMatchObject({ data: { body: "meu" }, tags: ["casa"], revision: 1 });
    });

    test("apagar esconde o artefato, guarda a linha e nao deixa editar depois", async () => {
      const note = await saved(textArtifact(USER, "some"));

      await artifacts.delete(note.id, USER);

      expect(await artifacts.findById(note.id)).toBeNull();
      const [row] = await selectRows<{ deleted_at: string }>(ctx.db, "SELECT deleted_at FROM artifacts WHERE id = $1", [note.id]);
      expect(new Date(row.deleted_at).getTime()).not.toBeNaN();
      await expect(artifacts.update(note.revise({ data: { body: "tarde demais" } }), USER, 1)).rejects.toThrow(
        ArtifactNotFoundError,
      );
      await expect(artifacts.delete(note.id, USER)).rejects.toThrow(ArtifactNotFoundError);
    });

    test("um artefato global nao e editado nem apagado por um usuario", async () => {
      const [global] = await artifacts.findByIds([GLOBAL_WORKOUT_ID]);
      expect(global.isGlobal).toBe(true);
      // O dominio ja recusa `revise` num artefato global; a linha e montada a mao para chegar ao repositorio.
      const forged = Artifact.rehydrate({
        id: global.id,
        name: "Corrida do usuario",
        type: "workout",
        schemaVersion: 1,
        data: global.data,
        revision: 2,
        createdAt: global.createdAt,
        updatedAt: new Date(),
      });

      await expect(artifacts.update(forged, USER, 1)).rejects.toThrow(ArtifactOwnershipError);
      await expect(artifacts.delete(global.id, USER)).rejects.toThrow(ArtifactOwnershipError);

      expect(await found(GLOBAL_WORKOUT_ID)).toMatchObject({ name: "Corrida", revision: 1 });
    });
  });

  describe("listas", () => {
    test("listByUserId traz os do usuario, do editado mais recentemente ao mais antigo, sem copias nem apagados", async () => {
      const oldest = await saved(textArtifact(USER, "mais antigo"));
      const newest = await saved(foodArtifact(USER, "Marmita", 500));
      const middle = await saved(textArtifact(USER, "do meio"));
      const copy = await saved(newest.copyForTask(USER, "meia porcao"));
      const removed = await saved(textArtifact(USER, "apagado"));
      await artifacts.delete(removed.id, USER);
      await saved(textArtifact(OTHER_USER, "do outro"));
      for (const [id, updatedAt] of [
        [oldest.id, "2026-11-01T10:00:00Z"],
        [middle.id, "2026-11-02T10:00:00Z"],
        [newest.id, "2026-11-03T10:00:00Z"],
        [copy.id, "2026-11-04T10:00:00Z"],
      ]) {
        await ctx.db.execute(sql`UPDATE artifacts SET updated_at = ${at(updatedAt)} WHERE id = ${id}`);
      }

      const listed = await artifacts.listByUserId(USER);

      expect(listed.map((artifact) => artifact.id)).toEqual([newest.id, middle.id, oldest.id]);
      // A copia existe e e do usuario, so nao entra na lista.
      expect(await found(copy.id)).toMatchObject({ derived: true, data: { quantity: "meia porcao" } });
    });

    test("listByUserId filtra por tipo", async () => {
      const note = await saved(textArtifact(USER, "nota"));
      const food = await saved(foodArtifact(USER, "Marmita", 500));
      const sleep = await saved(Artifact.create({ userId: USER, type: "sleep", data: { trackedSleepTime: 400, score: 70 } }));

      const ids = async (types: string[]) => (await artifacts.listByUserId(USER, { types })).map((artifact) => artifact.id).sort();

      expect(await ids(["food"])).toEqual([food.id]);
      expect(await ids(["food", "sleep"])).toEqual([food.id, sleep.id].sort());
      // Lista de tipos vazia e o mesmo que nao filtrar.
      expect(await ids([])).toEqual([note.id, food.id, sleep.id].sort());
    });

    test("listGlobal traz os globais do tipo, por nome", async () => {
      await saved(Artifact.create({ type: "food", name: "Banana", data: foodData(90) }));
      await saved(Artifact.create({ type: "food", name: "Abacate", data: foodData(160) }));
      await saved(foodArtifact(USER, "Marmita do usuario", 500));

      expect((await artifacts.listGlobal("food")).map((artifact) => artifact.name)).toEqual(["Abacate", "Banana"]);
      expect((await artifacts.listGlobal("workout")).map((artifact) => artifact.name)).toEqual([
        "Caminhada",
        "Corrida",
        "Esteira",
        "Livre",
        "Musculação",
      ]);
      expect((await artifacts.listByUserId(USER)).map((artifact) => artifact.name)).toEqual(["Marmita do usuario"]);
    });
  });

  describe("alimento a espera dos nutrientes", () => {
    async function pendingFood(): Promise<{ food: Artifact; payload: FoodGenerationPayload }> {
      const food = await saved(Artifact.create({ userId: USER, type: "food", name: "Feijoada", data: pendingFoodData("feijoada completa") }));
      const payload: FoodGenerationPayload = { artifactId: food.id, userId: USER, expectedRevision: 1, description: "feijoada completa", name: "Feijoada" };
      return { food, payload };
    }

    test("inserir nao abre pedido de construcao nem job no app.db: a execucao food-generation nasce no agents.db", async () => {
      await saved(Artifact.create({ userId: USER, type: "food", name: "Feijoada", data: pendingFoodData("feijoada completa") }));

      expect(await countRows(ctx.db, "tasks")).toBe(0);
    });

    test("alimento com os nutrientes ja informados nao abre pedido nem job", async () => {
      await saved(foodArtifact(USER, "Marmita", 500));
      await saved(Artifact.create({ type: "food", name: "Global pendente", data: pendingFoodData("sem dono") }));

      expect(await countRows(ctx.db, "tasks")).toBe(0);
    });

    test("o alimento pendente que nasce com uma tarefa tambem nao abre pedido nem job no app.db", async () => {
      const food = Artifact.create({ userId: USER, type: "food", name: "Feijoada", data: pendingFoodData("feijoada") });
      const meal = referenceTask(USER, "Almoco", "2026-11-10T15:00:00Z", { kind: "meal", artifactLinks: [link(food.id, "creates")] });

      await tasks.save(meal, { created: [food] });

      expect(await countRows(ctx.db, "tasks")).toBe(1);
    });

    test("listPendingFoods devolve so os alimentos vivos de usuario ainda pendentes, ate a carencia, em ordem de id e por pagina", async () => {
      const first = await saved(Artifact.create({ userId: USER, type: "food", name: "A", data: pendingFoodData("arroz") }));
      const second = await saved(Artifact.create({ userId: OTHER_USER, type: "food", name: "B", data: pendingFoodData("feijao") }));
      const deleted = await saved(Artifact.create({ userId: USER, type: "food", name: "Apagado", data: pendingFoodData("x") }));
      await artifacts.delete(deleted.id, USER);
      await saved(foodArtifact(USER, "Pronto", 400));
      await saved(Artifact.create({ type: "food", name: "Global", data: pendingFoodData("sem dono") }));
      await saved(textArtifact(USER, "nota"));
      const future = new Date(Date.now() + 60_000);

      const all = await artifacts.listPendingFoods({ updatedBefore: future, limit: 10 });
      expect(all.map((food) => food.id)).toEqual([first.id, second.id].sort());
      expect(all.find((food) => food.id === first.id)).toMatchObject({ userId: USER, name: "A", revision: 1, description: "arroz" });

      const page = await artifacts.listPendingFoods({ updatedBefore: future, limit: 1 });
      expect(page).toHaveLength(1);
      const next = await artifacts.listPendingFoods({ updatedBefore: future, afterId: page[0].id, limit: 1 });
      expect(next.map((food) => food.id)).toEqual(all.slice(1, 2).map((food) => food.id));

      expect(await artifacts.listPendingFoods({ updatedBefore: new Date(Date.now() - 60_000), limit: 10 })).toEqual([]);
    });

    test("concluir grava os nutrientes e sobe a revisao", async () => {
      const { food, payload } = await pendingFood();

      const applied = await artifacts.finishFoodGeneration(payload, generatedFood("feijoada completa"));

      expect(applied).toBe(true);
      const read = await found(food.id);
      expect(read.revision).toBe(2);
      expect(read.data).toMatchObject({
        generation: { status: "completed" },
        nutritionSource: "model-estimate",
        totals: { totalCaloriesKcal: 640 },
      });
    });

    test("uma geracao que falhou marca o alimento como failed", async () => {
      const { food, payload } = await pendingFood();

      const applied = await artifacts.finishFoodGeneration(payload, generatedFood("feijoada completa", "failed"));

      expect(applied).toBe(true);
      expect((await found(food.id)).data).toMatchObject({ generation: { status: "failed" } });
    });

    test("nao aplica se a revisao, a descricao ou o nome mudaram desde o pedido", async () => {
      const stale: Array<[string, (payload: FoodGenerationPayload) => FoodGenerationPayload]> = [
        ["revisao", (payload) => ({ ...payload, expectedRevision: 2 })],
        ["descricao", (payload) => ({ ...payload, description: "outra descricao" })],
        ["nome", (payload) => ({ ...payload, name: "Outro nome" })],
      ];
      for (const [what, change] of stale) {
        await ctx.reset();
        const { food, payload } = await pendingFood();

        const applied = await artifacts.finishFoodGeneration(change(payload), generatedFood("feijoada completa"));

        expect(applied, what).toBe(false);
        expect(await found(food.id), what).toMatchObject({ revision: 1, data: { generation: { status: "pending" } } });
      }
    });

    test("sem data, nao grava nada", async () => {
      const { food, payload } = await pendingFood();

      expect(await artifacts.finishFoodGeneration(payload, null)).toBe(false);

      expect((await found(food.id)).revision).toBe(1);
    });

    test("uma segunda gravacao do mesmo resultado nao se aplica", async () => {
      const { payload } = await pendingFood();
      await artifacts.finishFoodGeneration(payload, generatedFood("feijoada completa"));

      expect(await artifacts.finishFoodGeneration(payload, generatedFood("feijoada completa"))).toBe(false);
    });
  });

  describe("SqliteArtifactTaskLinkQuery", () => {
    test("lista as tarefas vivas de cada artefato, do mais antigo ao mais novo e os sem inicio no fim", async () => {
      const links = new SqliteArtifactTaskLinkQuery(ctx.db);
      const note = await saved(textArtifact(USER, "nota"));
      const lonely = await saved(textArtifact(USER, "sem tarefa"));
      const other = await saved(textArtifact(USER, "outra"));

      const late = referenceTask(USER, "Tarde", "2026-11-10T18:00:00Z", { artifactLinks: [link(note.id), link(other.id)] });
      const early = referenceTask(USER, "Cedo", "2026-11-10T08:00:00Z", { artifactLinks: [link(note.id, "creates")] });
      const noStart = trackedTask(USER, "Sem hora", { artifactLinks: [link(note.id)] });
      const removed = referenceTask(USER, "Apagado", "2026-11-10T09:00:00Z", { artifactLinks: [link(note.id)] });
      for (const task of [late, early, noStart, removed]) await tasks.save(task);
      await tasks.delete(removed.id, USER);

      const found = await links.linksOf([note.id, lonely.id, other.id]);

      expect([...found.keys()].sort()).toEqual([note.id, other.id].sort());
      expect(found.get(note.id)).toEqual([
        {
          taskId: early.id,
          relation: "creates",
          name: "Cedo",
          kind: "common",
          origin: "person",
          startedAt: at("2026-11-10T08:00:00Z"),
          estimatedFinishAt: at("2026-11-10T09:00:00Z"),
        },
        {
          taskId: late.id,
          relation: "uses",
          name: "Tarde",
          kind: "common",
          origin: "person",
          startedAt: at("2026-11-10T18:00:00Z"),
          estimatedFinishAt: at("2026-11-10T19:00:00Z"),
        },
        {
          taskId: noStart.id,
          relation: "uses",
          name: "Sem hora",
          kind: "common",
          origin: "person",
          startedAt: undefined,
          estimatedFinishAt: undefined,
        },
      ]);
      expect(found.get(other.id)?.map((entry) => entry.taskId)).toEqual([late.id]);
      expect(await links.linksOf([])).toEqual(new Map());
    });
  });

  describe("Salvos (bookmarked_at)", () => {
    test("salvar e tirar mexem so em bookmarked_at: a revisao e updatedAt ficam, e a edicao do conteudo nao tira de Salvos", async () => {
      const note = await saved(textArtifact(USER, "Para ver depois"));
      const before = await found(note.id);
      expect(before.bookmarkedAt).toBeUndefined();

      const at1 = new Date("2026-12-15T10:00:00.000Z");
      const savedNote = await artifacts.setBookmark(note.id, USER, at1);
      expect(savedNote.bookmarkedAt).toEqual(at1);
      const read = await found(note.id);
      expect(read.bookmarkedAt).toEqual(at1);
      expect(read.revision).toBe(before.revision);
      expect(read.updatedAt).toEqual(before.updatedAt);

      await artifacts.update(read.revise({ name: "Outro nome" }), USER, read.revision);
      expect((await found(note.id)).bookmarkedAt).toEqual(at1);

      await artifacts.setBookmark(note.id, USER, null);
      expect((await found(note.id)).bookmarkedAt).toBeUndefined();
    });

    test("salvar de novo o que ja esta salvo mantem o instante", async () => {
      const note = await saved(textArtifact(USER, "Duas vezes"));
      const first = new Date("2026-12-15T10:00:00.000Z");

      await artifacts.setBookmark(note.id, USER, first);
      await artifacts.setBookmark(note.id, USER, new Date("2026-12-15T11:00:00.000Z"));

      expect((await found(note.id)).bookmarkedAt).toEqual(first);
    });

    test("a lista do usuario traz o instante de cada artefato salvo", async () => {
      const saved1 = await saved(textArtifact(USER, "Salvo"));
      await saved(textArtifact(USER, "Solto"));
      await artifacts.setBookmark(saved1.id, USER, new Date("2026-12-15T10:00:00.000Z"));

      const listed = await artifacts.listByUserId(USER);

      expect(listed.filter((item) => item.bookmarkedAt).map((item) => item.id)).toEqual([saved1.id]);
    });

    test("recusa o artefato que nao existe, o de outro usuario e o global", async () => {
      const theirs = await saved(textArtifact(OTHER_USER, "Dele"));

      await expect(artifacts.setBookmark("nao-existe", USER, new Date())).rejects.toThrow(ArtifactNotFoundError);
      await expect(artifacts.setBookmark(theirs.id, USER, new Date())).rejects.toThrow(ArtifactOwnershipError);
      await expect(artifacts.setBookmark(GLOBAL_WORKOUT_ID, USER, new Date())).rejects.toThrow(ArtifactOwnershipError);
      expect((await found(theirs.id)).bookmarkedAt).toBeUndefined();
    });
  });

  describe("SqliteWorkoutCatalog", () => {
    test("le os exercicios globais da migration pelo codigo, na ordem pedida", async () => {
      const catalog = new SqliteWorkoutCatalog(ctx.db);

      expect(await catalog.findActiveByCodes(["weightlifting", "running", "weightlifting"])).toEqual([
        { code: "weightlifting", name: "Musculação", category: "strength", active: true },
        { code: "running", name: "Corrida", category: "cardio", active: true },
        { code: "weightlifting", name: "Musculação", category: "strength", active: true },
      ]);
      expect(await catalog.findActiveByCodes(["walking", "treadmill", "free"])).toHaveLength(3);
      expect(await catalog.findActiveByCodes([])).toEqual([]);
    });

    test("recusa codigo desconhecido, exercicio inativo e exercicio que nao e global", async () => {
      const catalog = new SqliteWorkoutCatalog(ctx.db);
      await saved(Artifact.create({ userId: USER, type: "workout", name: "Yoga", data: { code: "yoga", category: "free" } }));

      await expect(catalog.findActiveByCodes(["running", "swimming" as WorkoutCode])).rejects.toThrow(ArtifactValidationError);
      await expect(catalog.findActiveByCodes(["yoga" as WorkoutCode])).rejects.toThrow(/Unknown or inactive workout code: yoga/);

      // Os exercicios da migration sobrevivem ao reset: o que este teste muda, ele desfaz.
      await ctx.db.execute(sql`UPDATE artifacts SET data = json_patch(data, '{"active": false}') WHERE data ->> 'code' = 'free' AND user_id IS NULL`);
      try {
        await expect(catalog.findActiveByCodes(["free"])).rejects.toThrow(/Unknown or inactive workout code: free/);
      } finally {
        await ctx.db.execute(sql`UPDATE artifacts SET data = json_patch(data, '{"active": true}') WHERE data ->> 'code' = 'free' AND user_id IS NULL`);
      }
    });
  });
});
