import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Artifact, EntityBatchConflictError, Task } from "../..";
import { SqliteScopedSqlQuery } from "../agent-sql/sqlite-scoped-sql.query";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { OTHER_USER, USER, countRows, referenceTask, selectRows, textArtifact } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * A proveniencia (`created_by_run_id`) e a idempotencia (`idempotency_key`) das escritas dos agentes: pelo
 * repositorio (`save`) e pelo escritor em lote, os dois caminhos de criacao de `app.db`.
 */
describe("a chave de idempotencia na criacao", () => {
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

  const task = (props: Partial<Parameters<typeof Task.create>[0]> = {}) =>
    referenceTask(USER, "Marcar dentista", "2026-11-10T15:00:00Z", props);

  describe("repositorio de tarefas", () => {
    test("a execucao que criou volta na leitura da tarefa", async () => {
      const created = task({ createdByRunId: "run-1" });
      await tasks.save(created);

      expect((await tasks.findById(created.id))?.createdByRunId).toBe("run-1");
      expect((await tasks.findByIds([created.id]))[0]?.createdByRunId).toBe("run-1");
    });

    test("a mesma chave devolve a tarefa que ja foi criada, sem criar outra", async () => {
      const first = task({ idempotencyKey: "run-1:call-1", createdByRunId: "run-1" });
      const retry = task({ idempotencyKey: "run-1:call-1", createdByRunId: "run-1" });

      const savedFirst = await tasks.save(first);
      const savedRetry = await tasks.save(retry);

      expect(savedFirst.id).toBe(first.id);
      expect(savedRetry.id).toBe(first.id);
      expect(retry.id).not.toBe(first.id);
      expect(await countRows(ctx.db, "tasks")).toBe(1);
    });

    test("a repeticao nao grava o que viajava com a tarefa: etiquetas e artefatos", async () => {
      await tasks.save(task({ idempotencyKey: "k", tags: ["saude"] }));
      const note = textArtifact(USER, "so da repeticao");

      await tasks.save(task({ idempotencyKey: "k", tags: ["outra"] }), { created: [note] });

      expect(await countRows(ctx.db, "artifacts", "id = $1", [note.id])).toBe(0);
      expect(await countRows(ctx.db, "tags")).toBe(1);
      expect(await countRows(ctx.db, "task_tags")).toBe(1);
    });

    test("a chave e de cada usuario: a de um nunca devolve a tarefa de outro", async () => {
      const mine = await tasks.save(task({ idempotencyKey: "k" }));
      const theirs = await tasks.save(referenceTask(OTHER_USER, "Outra", "2026-11-10T15:00:00Z", { idempotencyKey: "k" }));

      expect(theirs.id).not.toBe(mine.id);
      expect(await countRows(ctx.db, "tasks")).toBe(2);
    });

    test("sem chave nada e deduplicado", async () => {
      await tasks.save(task());
      await tasks.save(task());

      expect(await countRows(ctx.db, "tasks")).toBe(2);
    });

    test("a chave continua valendo depois que a tarefa e apagada: o retry nao a recria", async () => {
      const first = await tasks.save(task({ idempotencyKey: "k" }));
      await tasks.delete(first.id, USER);

      await tasks.save(task({ idempotencyKey: "k" }));

      expect(await countRows(ctx.db, "tasks")).toBe(1);
    });

    test("dois retries ao mesmo tempo acabam em uma tarefa so", async () => {
      const saved = await Promise.all(
        Array.from({ length: 5 }, () => tasks.save(task({ idempotencyKey: "k" }))),
      );

      expect(new Set(saved.map((each) => each.id)).size).toBe(1);
      expect(await countRows(ctx.db, "tasks")).toBe(1);
    });
  });

  describe("repositorio de artefatos", () => {
    test("a execucao que criou volta na leitura do artefato", async () => {
      const created = Artifact.create({ userId: USER, data: { body: "a" }, createdByRunId: "run-7" });
      await artifacts.save(created);

      expect((await artifacts.findById(created.id))?.createdByRunId).toBe("run-7");
      expect((await artifacts.listByUserId(USER))[0]?.createdByRunId).toBe("run-7");
    });

    test("a mesma chave devolve o artefato que ja foi criado, sem criar outro nem repetir as etiquetas", async () => {
      const first = Artifact.create({ userId: USER, data: { body: "a" }, tags: ["x"], idempotencyKey: "k" });
      const retry = Artifact.create({ userId: USER, data: { body: "a" }, tags: ["y"], idempotencyKey: "k" });

      const savedFirst = await artifacts.save(first);
      const savedRetry = await artifacts.save(retry);

      expect(savedFirst.id).toBe(first.id);
      expect(savedRetry.id).toBe(first.id);
      expect(await countRows(ctx.db, "artifacts", "idempotency_key = 'k'")).toBe(1);
      expect(await countRows(ctx.db, "artifact_tags")).toBe(1);
    });

    test("a chave e de cada usuario", async () => {
      await artifacts.save(Artifact.create({ userId: USER, data: { body: "a" }, idempotencyKey: "k" }));
      await artifacts.save(Artifact.create({ userId: OTHER_USER, data: { body: "a" }, idempotencyKey: "k" }));

      expect(await countRows(ctx.db, "artifacts", "idempotency_key = 'k'")).toBe(2);
    });
  });

  describe("escritor em lote", () => {
    const batchOf = (key: string, run = "run-1") => {
      const newTask = task({ idempotencyKey: `${key}:task`, createdByRunId: run });
      const newNote = Artifact.create({ userId: USER, data: { body: "nota" }, idempotencyKey: `${key}:note`, createdByRunId: run });
      return {
        newTask,
        newNote,
        batch: {
          userId: USER,
          origin: "person" as const,
          tasks: [{ op: "create" as const, entity: newTask }],
          artifacts: [{ op: "create" as const, entity: newNote }],
        },
      };
    };

    test("grava a execucao que criou e a chave das entidades novas", async () => {
      const { newTask, newNote, batch } = batchOf("call-1");

      await writer.commit(batch);

      const [taskRow] = await selectRows(ctx.db, "SELECT created_by_run_id AS run, idempotency_key AS key FROM tasks WHERE id = $1", [newTask.id]);
      const [noteRow] = await selectRows(ctx.db, "SELECT created_by_run_id AS run, idempotency_key AS key FROM artifacts WHERE id = $1", [newNote.id]);
      expect(taskRow).toEqual({ run: "run-1", key: "call-1:task" });
      expect(noteRow).toEqual({ run: "run-1", key: "call-1:note" });
    });

    test("o mesmo lote reenviado devolve o que ja foi criado e nao grava nada de novo", async () => {
      const first = batchOf("call-1");
      await writer.commit(first.batch);
      const retry = batchOf("call-1");
      let wrote = false;

      const result = await writer.commit({
        ...retry.batch,
        afterWrite: async () => {
          wrote = true;
        },
      });

      expect(wrote).toBe(false);
      expect(result.replayed?.tasks.map((each) => each.id)).toEqual([first.newTask.id]);
      expect(result.replayed?.artifacts.map((each) => each.id)).toEqual([first.newNote.id]);
      expect(await countRows(ctx.db, "tasks")).toBe(1);
      expect(await countRows(ctx.db, "artifacts", "id NOT LIKE '01KDVDNA0%'")).toBe(1);
    });

    test("um lote novo nao devolve nada como repetido", async () => {
      const result = await writer.commit(batchOf("call-1").batch);

      expect(result.replayed).toBeUndefined();
    });

    test("um lote com so parte das chaves ja usadas e recusado inteiro", async () => {
      await tasks.save(task({ idempotencyKey: "call-2:task" }));
      const { newNote, batch } = batchOf("call-2");

      await expect(writer.commit(batch)).rejects.toBeInstanceOf(EntityBatchConflictError);

      expect(await countRows(ctx.db, "artifacts", "id = $1", [newNote.id])).toBe(0);
    });

    test("a chave de outro usuario nao conta como repeticao", async () => {
      await tasks.save(referenceTask(OTHER_USER, "De outro", "2026-11-10T15:00:00Z", { idempotencyKey: "call-3:task" }));

      const result = await writer.commit(batchOf("call-3").batch);

      expect(result.replayed).toBeUndefined();
      expect(await countRows(ctx.db, "tasks")).toBe(2);
    });
  });

  describe("consultas do dominio", () => {
    test("a consulta SQL do agente enxerga a execucao que criou a tarefa e o artefato, e nao a chave", async () => {
      const created = task({ createdByRunId: "run-8", idempotencyKey: "segredo-da-chave" });
      await tasks.save(created);
      await artifacts.save(Artifact.create({ userId: USER, name: "Nota", data: { body: "a" }, createdByRunId: "run-8" }));
      const scoped = new SqliteScopedSqlQuery(ctx.db);

      const taskRows = await scoped.run({ userId: USER, sql: "SELECT id, created_by_run_id FROM tasks" });
      const artifactRows = await scoped.run({ userId: USER, sql: "SELECT created_by_run_id FROM artifacts WHERE name = 'Nota'" });
      const key = await scoped.run({ userId: USER, sql: "SELECT idempotency_key FROM tasks" });

      expect(taskRows).toMatchObject({ ok: true, rows: [[created.id, "run-8"]] });
      expect(artifactRows).toMatchObject({ ok: true, rows: [["run-8"]] });
      expect(key.ok).toBe(false);
    });

    test("o cartao da agenda traz a execucao que criou a tarefa", async () => {
      const created = task({ createdByRunId: "run-5" });
      await tasks.save(created);

      const page = await new SqliteTaskCardQuery(ctx.db).agenda({ userId: USER, limit: 10 });

      expect(page.items.map((card) => [card.task.id, card.task.createdByRunId])).toEqual([[created.id, "run-5"]]);
    });
  });
});
