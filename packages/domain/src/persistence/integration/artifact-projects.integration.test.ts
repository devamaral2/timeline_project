import { ulid } from "ulid";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Artifact, EntityBatchConflictError, ProjectNotFoundError, Task } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { USER, OTHER_USER, selectRows, trackedTask } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/** O projeto do artefato (ADR 0028): escolhido, o da tarefa em que nasce ou o `diario`. */
describe("o projeto do artefato", () => {
  let ctx: SqliteTestContext;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;
  let writer: SqliteEntityBatchWriter;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    artifacts = new SqliteArtifactRepository(ctx.db);
    writer = new SqliteEntityBatchWriter(ctx.db);
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const project = async (userId: string, name: string) => {
    const id = ulid();
    await ctx.db.execute(sql`INSERT INTO projects (id, user_id, name, glyph) VALUES (${id}, ${userId}, ${name}, 'knot')`);
    return id;
  };
  const projectNameOf = async (artifactId: string) =>
    (
      await selectRows<{ name: string | null }>(
        ctx.db,
        "SELECT p.name FROM artifacts a LEFT JOIN projects p ON p.id = a.project_id WHERE a.id = $1",
        [artifactId],
      )
    )[0]?.name;
  const note = (props: { projectId?: string | null } = {}) =>
    Artifact.create({ userId: USER, type: "text", data: { body: "texto" }, ...props });
  const taskWith = (artifact: Artifact, projectId?: string) =>
    Task.create({
      userId: USER,
      name: "Pintar",
      status: "todo",
      projectId,
      artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
    });

  test("solto e sem escolha, fica no diario", async () => {
    const loose = note();
    await artifacts.save(loose);
    expect(await projectNameOf(loose.id)).toBe("diario");
  });

  test("o escolhido vale, e um projeto de outro usuario e recusado", async () => {
    const chosen = note({ projectId: await project(USER, "Casa") });
    await artifacts.save(chosen);
    expect(await projectNameOf(chosen.id)).toBe("Casa");

    const foreign = note({ projectId: await project(OTHER_USER, "Alheio") });
    await expect(artifacts.save(foreign)).rejects.toThrow(ProjectNotFoundError);
  });

  test("o que nasce numa tarefa, pela tarefa ou pelo lote, fica no projeto dela", async () => {
    const casa = await project(USER, "Casa");
    const viaTask = note();
    await tasks.save(taskWith(viaTask, casa), { created: [viaTask] });
    expect(await projectNameOf(viaTask.id)).toBe("Casa");

    const viaBatch = note();
    await writer.commit({
      userId: USER,
      origin: "person" as const,
      tasks: [{ op: "create", entity: taskWith(viaBatch, casa) }],
      artifacts: [{ op: "create", entity: viaBatch }],
    });
    expect(await projectNameOf(viaBatch.id)).toBe("Casa");
  });

  test("em mais de uma tarefa vale a primeira da lista, nao a mais antiga", async () => {
    const older = trackedTask(USER, "Antiga");
    await tasks.save(older);
    const newer = Task.create({ userId: USER, name: "Nova", status: "todo", projectId: await project(USER, "Casa") });
    await tasks.save(newer);
    const shared = note();
    const linked = (task: Task) =>
      ({
        op: "update" as const,
        entity: task.revise({ artifactLinks: [{ artifactId: shared.id, relation: "creates", fromRecurrence: false }] }),
        expectedRevision: task.revision,
      });
    const stored = async (id: string) => (await tasks.findById(id)) as Task;

    await writer.commit({
      userId: USER,
      origin: "person" as const,
      tasks: [linked(await stored(newer.id)), linked(await stored(older.id))],
      artifacts: [{ op: "create", entity: shared }],
    });

    expect(await projectNameOf(shared.id)).toBe("Casa");
  });

  test("o projeto escolhido para o artefato vence o da tarefa", async () => {
    const own = note({ projectId: await project(USER, "Estudos") });
    await tasks.save(taskWith(own, await project(USER, "Casa")), { created: [own] });
    expect(await projectNameOf(own.id)).toBe("Estudos");
  });

  test("ligar um artefato que ja existe a uma tarefa nao muda o projeto dele", async () => {
    const existing = note();
    await artifacts.save(existing);
    await tasks.save(taskWith(existing, await project(USER, "Casa")));
    expect(await projectNameOf(existing.id)).toBe("diario");
  });

  test("a edicao move o artefato, null volta ao diario e uma edicao de texto nao mexe no projeto", async () => {
    const casa = await project(USER, "Casa");
    const loose = note();
    await artifacts.save(loose);
    const read = async () => (await artifacts.findById(loose.id)) as Artifact;

    let current = await read();
    await artifacts.update(current.revise({ projectId: casa }), USER, current.revision);
    current = await read();
    expect(current.projectId).toBe(casa);

    await artifacts.update(current.revise({ name: "Outro nome" }), USER, current.revision);
    expect(await projectNameOf(loose.id)).toBe("Casa");

    current = await read();
    await artifacts.update(current.revise({ projectId: null }), USER, current.revision);
    expect(await projectNameOf(loose.id)).toBe("diario");
  });

  test("a lista de tarefas e a agenda filtram pelo projeto", async () => {
    const casa = await project(USER, "Casa");
    const startedAt = new Date("2026-09-15T12:00:00.000Z");
    const inside = Task.create({ userId: USER, name: "Dentro", status: "todo", projectId: casa, startedAt });
    const outside = trackedTask(USER, "Fora");
    await tasks.save(inside);
    await tasks.save(outside);
    const cards = new SqliteTaskCardQuery(ctx.db);

    expect((await cards.tracked({ userId: USER, projectId: casa })).map((card) => card.task.name)).toEqual(["Dentro"]);
    expect((await cards.agenda({ userId: USER, projectId: casa, limit: 10 })).items.map((card) => card.task.name)).toEqual([
      "Dentro",
    ]);
  });

  test("o lote cria o projeto novo antes do que aponta para ele, e volta inteiro se o nome ja foi tomado", async () => {
    const batchWith = (projectName: string) => {
      const created = { id: ulid(), name: projectName };
      const artifact = note({ projectId: created.id });
      const task = Task.create({ userId: USER, name: "Passagem", status: "todo", projectId: created.id });
      return {
        artifact,
        batch: {
          userId: USER,
          origin: "person" as const,
          projects: [created],
          tasks: [{ op: "create" as const, entity: task }],
          artifacts: [{ op: "create" as const, entity: artifact }],
        },
      };
    };
    const first = batchWith("Chile");
    await writer.commit(first.batch);
    expect(await projectNameOf(first.artifact.id)).toBe("Chile");

    const clash = batchWith("chile");
    await expect(writer.commit(clash.batch)).rejects.toThrow(EntityBatchConflictError);
    expect(await artifacts.findById(clash.artifact.id)).toBeNull();
  });
});
