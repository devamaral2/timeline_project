import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, Artifact, ArtifactValidationError, type TrainingData } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteWorkoutCatalog } from "../artifacts/sqlite-workout.catalog";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { USER, textArtifact } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * A edicao de um treino pelo agente (S06b, port de `request-target-edit-worker.test.ts`, "training-edit"): a lista de treinos
 * que ele manda e a que fica, o nome sai do catalogo global e as calorias totais sao a soma. Os valores sao absolutos.
 */
describe("a edicao de treino pelo agente", () => {
  let ctx: SqliteTestContext;
  let workspace: AgentWorkspace;
  let artifacts: SqliteArtifactRepository;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    artifacts = new SqliteArtifactRepository(ctx.db);
    workspace = new AgentWorkspace({
      tasks: new SqliteTaskRepository(ctx.db),
      artifacts,
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      batchWriter: new SqliteEntityBatchWriter(ctx.db),
      workouts: new SqliteWorkoutCatalog(ctx.db),
    });
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const seed = (data: unknown) => artifacts.save(Artifact.create({ userId: USER, type: "training", data }));
  const running = { workoutCode: "running" as const, calories: 300, duration: 30, pace: 5, distance: 6 };
  const dataOf = async (id: string) => (await artifacts.findById(id))?.data as TrainingData;

  test("a lista nova vira o treino: nome do catalogo, calorias somadas e as que nao foram ditas ficam as do treino que existia", async () => {
    const training = await seed({
      workouts: [{ id: "w1", workoutCode: "running", workoutName: "Corrida", calories: 300, duration: 30, pace: 5, distance: 6 }],
      caloriesBurned: 300,
    });

    const { changed } = await workspace.updateArtifact({
      origin: "model",
      userId: USER,
      id: training.id,
      workouts: [
        { workoutCode: "running", duration: 40, pace: 5, distance: 7 },
        { workoutCode: "weightlifting", calories: 100, duration: 20, sets: [{ exercise: "Supino", repetitions: 10, weight: 40 }] },
      ],
    });

    expect(changed).toBe(true);
    const data = await dataOf(training.id);
    expect(data.workouts).toHaveLength(2);
    expect(data.workouts[0]).toMatchObject({ id: "w1", workoutName: "Corrida", calories: 300, duration: 40, distance: 7 });
    expect(data.workouts[1]).toMatchObject({
      workoutCode: "weightlifting", workoutName: "Musculação", calories: 100, sets: [{ exercise: "Supino", repetitions: 10, weight: 40 }],
    });
    expect(data.caloriesBurned).toBe(400);
  });

  test("so o titulo: sem workouts os treinos ficam", async () => {
    const training = await seed({
      workouts: [{ id: "w1", workoutCode: "free", workoutName: "Livre", calories: 50, duration: 10 }], caloriesBurned: 50,
    });

    await workspace.updateArtifact({ origin: "model", userId: USER, id: training.id, name: "Treino leve" });

    expect((await artifacts.findById(training.id))?.name).toBe("Treino leve");
    expect(await dataOf(training.id)).toMatchObject({ workouts: [{ id: "w1" }], caloriesBurned: 50 });
  });

  test("repetir a mesma edicao nao muda nada: as series da musculacao guardam os ids", async () => {
    const training = await seed({ workouts: [], caloriesBurned: 0 });
    const edit = {
      origin: "model" as const,
      userId: USER,
      id: training.id,
      workouts: [
        running,
        { workoutCode: "weightlifting" as const, calories: 80, duration: 20, sets: [{ exercise: "Supino", repetitions: 10, weight: 40 }, { exercise: "Remada", repetitions: 8, weight: 30 }] },
      ],
    };
    const first = await workspace.updateArtifact(edit);
    const again = await workspace.updateArtifact(edit);

    expect(first.changed).toBe(true);
    expect(again.changed).toBe(false);
    expect((await artifacts.findById(training.id))?.revision).toBe(2);
  });

  test("a lista vazia limpa os treinos", async () => {
    const training = await seed({ workouts: [{ id: "w1", workoutCode: "free", workoutName: "Livre", calories: 50, duration: 10 }], caloriesBurned: 50 });
    await workspace.updateArtifact({ origin: "model", userId: USER, id: training.id, workouts: [] });
    expect(await dataOf(training.id)).toEqual({ workouts: [], caloriesBurned: 0 });
  });

  test("um codigo que o catalogo nao conhece, valores negativos e o campo num artefato de outro tipo sao recusados", async () => {
    const training = await seed({ workouts: [], caloriesBurned: 0 });
    await expect(
      workspace.updateArtifact({ origin: "model", userId: USER, id: training.id, workouts: [{ workoutCode: "surf" as never, duration: 10 }] }),
    ).rejects.toBeInstanceOf(ArtifactValidationError);
    await expect(
      workspace.updateArtifact({ origin: "model", userId: USER, id: training.id, workouts: [{ ...running, duration: -1 }] }),
    ).rejects.toBeInstanceOf(ArtifactValidationError);
    const note = await artifacts.save(textArtifact(USER, "nota"));
    await expect(workspace.updateArtifact({ origin: "model", userId: USER, id: note.id, workouts: [running] })).rejects.toThrow(/training/i);
    expect(await dataOf(training.id)).toEqual({ workouts: [], caloriesBurned: 0 });
  });

  test("dentro do lote, junto de outra edicao, e a repeticao da chamada tambem nao muda nada", async () => {
    const training = await seed({ workouts: [], caloriesBurned: 0 });
    const apply = () =>
      workspace.applyChanges({
        userId: USER, runId: "run-1", origin: "model", writeKey: (slot) => `call-1:${slot}`,
        artifactEdits: [{ id: training.id, name: "Corrida de terca", workouts: [running] }],
      });

    const first = await apply();
    const again = await apply();

    expect(first.touched).toMatchObject([{ kind: "artifact", artifactType: "training", operation: "update" }]);
    expect(again.touched).toMatchObject([{ kind: "artifact", operation: "update" }]);
    expect(await dataOf(training.id)).toMatchObject({ caloriesBurned: 300 });
    expect((await artifacts.findById(training.id))?.revision).toBe(2);
  });
});
