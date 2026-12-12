import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { ArtifactBuilder } from "../../../../api-core/artifacts/services/artifact-builder.service";
import { CreateTaskUseCase } from "../../../../api-core/tasks/create-task.usecase";
import { DailyReadingGate } from "../../../../api-core/tasks/daily-reading.gate";
import { SaveDailyReadingUseCase } from "../../../../features/save-daily-reading/save-daily-reading.usecase";
import { SqliteEntityBatchWriter } from "@repo/domain/persistence";
import { SqliteWorkoutCatalog } from "@repo/domain/persistence";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { USER, selectRows } from "@repo/domain/testing";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { SqliteTaskCardQuery } from "@repo/domain/persistence";
import { SqliteTaskRepository } from "@repo/domain/persistence";
import { RecordingSavedContentRuns } from "../../../../api-core/saved-content/testing/recording-saved-content-runs";

// 17/08/2026, 12:00 em Sao Paulo.
const now = new Date("2026-08-17T15:00:00.000Z");
const page = { url: "https://jornal.example/juros", title: "Juros caem", markdown: "O comitê cortou a taxa." };

describe("guardar página na Leitura diária no SQLite", () => {
  let ctx: SqliteTestContext;
  let useCase: SaveDailyReadingUseCase;
  let tasks: SqliteTaskRepository;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    const artifacts = new SqliteArtifactRepository(ctx.db);
    const builder = new ArtifactBuilder(new SqliteWorkoutCatalog(ctx.db));
    const writer = new SqliteEntityBatchWriter(ctx.db);
    const createTask = new CreateTaskUseCase(tasks, artifacts, builder, writer, () => now);
    const gate = new DailyReadingGate(new SqliteTaskCardQuery(ctx.db), artifacts, builder, createTask, writer, undefined, () => now);
    useCase = new SaveDailyReadingUseCase(gate, new RecordingSavedContentRuns());
  }, 60000);

  beforeEach(async () => {
    await ctx.reset();
  });

  afterAll(async () => {
    await ctx?.stop();
  });

  test("o artefato e a leitura entram juntos, com a execução como origem, e guardar de novo atualiza sem tarefa de agente", async () => {
    const first = await useCase.execute(page, { userId: USER });

    expect(await selectRows(ctx.db, "SELECT id FROM tasks WHERE actor = 'agent'")).toEqual([]);
    expect(await tasks.findById(first.taskId)).toMatchObject({ artifactLinks: [{ artifactId: first.artifactId, relation: "creates" }], createdByRunId: "run-1" });
    expect(await selectRows(ctx.db, "SELECT created_by_run_id FROM artifacts WHERE id = $1", [first.artifactId])).toEqual([{ created_by_run_id: "run-1" }]);

    const second = await useCase.execute({ ...page, markdown: "Texto atualizado." }, { userId: USER });

    expect(second).toMatchObject({ taskId: first.taskId, artifactId: first.artifactId, artifactCreated: false });
    expect(await selectRows(ctx.db, "SELECT id FROM tasks WHERE actor = 'agent'")).toEqual([]);
    expect(await selectRows(ctx.db, "SELECT created_by_run_id FROM artifacts WHERE id = $1", [first.artifactId])).toEqual([{ created_by_run_id: "run-1" }]);
  });
});
