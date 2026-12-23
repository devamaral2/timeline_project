import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, ProjectNotFoundError } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { insertProject } from "../projects/insert-project";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteCreatedByRunQuery } from "../agent-runs/sqlite-created-by-run.query";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { OTHER_USER, USER, countRows } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * O que o agente faz em `app.db` (spec #346, ticket #351): consulta e cria tarefas e artefatos gravando a execucao que
 * os criou e a chave de idempotencia. Um segundo envio da mesma chave devolve o que ja existe.
 */
describe("o espaco de trabalho do agente em app.db", () => {
  let ctx: SqliteTestContext;
  let workspace: AgentWorkspace;
  let createdByRun: SqliteCreatedByRunQuery;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    workspace = new AgentWorkspace({
      tasks: new SqliteTaskRepository(ctx.db),
      artifacts: new SqliteArtifactRepository(ctx.db),
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      batchWriter: new SqliteEntityBatchWriter(ctx.db),
    });
    createdByRun = new SqliteCreatedByRunQuery(ctx.db);
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const create = (key: string, name = "Ligar para o dentista", runId = "run-1", userId = USER) =>
    workspace.createTask({ origin: "model", userId, runId, idempotencyKey: key, name });

  test("cria a tarefa com a execucao e a chave, e a leitura da execucao a encontra", async () => {
    const { task, replayed } = await create("k1");

    expect(replayed).toBe(false);
    expect(task.createdByRunId).toBe("run-1");
    expect(task.idempotencyKey).toBe("k1");
    expect(task.status).toBe("todo");
    expect(await createdByRun.taskIdsOf(USER, "run-1")).toEqual([task.id]);
    expect(await createdByRun.taskIdsOf(USER, "run-2")).toEqual([]);
    expect(await createdByRun.taskIdsOf(OTHER_USER, "run-1")).toEqual([]);
  });

  test("a mesma chave nao duplica: devolve a tarefa que ja existe", async () => {
    const first = await create("k1");
    const again = await create("k1");

    expect(again.replayed).toBe(true);
    expect(again.task.id).toBe(first.task.id);
    expect(await countRows(ctx.db, "tasks", "created_by_run_id = 'run-1'")).toBe(1);
  });

  test("a chave de um usuario nunca devolve a tarefa de outro", async () => {
    const mine = await create("k1");
    const theirs = await create("k1", "Ligar para o dentista", "run-1", OTHER_USER);

    expect(theirs.replayed).toBe(false);
    expect(theirs.task.id).not.toBe(mine.task.id);
  });

  test("cria o artefato de texto com a execucao e a chave, sem duplicar no reenvio", async () => {
    const first = await workspace.createArtifact({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "a1", name: "Resumo", body: "# oi" });
    const again = await workspace.createArtifact({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "a1", name: "Resumo", body: "# oi" });

    expect(first.replayed).toBe(false);
    expect(first.artifact.type).toBe("text");
    expect(first.artifact.createdByRunId).toBe("run-1");
    expect(again.replayed).toBe(true);
    expect(again.artifact.id).toBe(first.artifact.id);
    expect(await createdByRun.artifactIdsOf(USER, "run-1")).toEqual([first.artifact.id]);
    expect(await countRows(ctx.db, "artifacts", "created_by_run_id = 'run-1'")).toBe(1);
  });

  test("o projeto nomeado precisa ser do usuario", async () => {
    await ctx.db.transaction((tx) => insertProject(tx, { id: "p1", userId: USER, name: "Casa", personal: false }));

    const inProject = await workspace.createTask({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "k1", name: "Pintar", projectId: "p1" });
    expect(inProject.task.projectId).toBe("p1");

    await expect(
      workspace.createTask({ origin: "model", userId: OTHER_USER, runId: "run-1", idempotencyKey: "k2", name: "Pintar", projectId: "p1" }),
    ).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(await countRows(ctx.db, "tasks", "user_id = ?", [OTHER_USER])).toBe(0);
  });

  test("consulta tarefas e artefatos do usuario por texto e projeto", async () => {
    await ctx.db.transaction((tx) => insertProject(tx, { id: "p1", userId: USER, name: "Casa", personal: false }));
    await workspace.createTask({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "k1", name: "Pintar a sala", projectId: "p1" });
    await workspace.createTask({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "k2", name: "Pagar a conta" });
    await workspace.createTask({ origin: "model", userId: OTHER_USER, runId: "run-9", idempotencyKey: "k3", name: "Pintar a cozinha" });
    await workspace.createArtifact({ origin: "model", userId: USER, runId: "run-1", idempotencyKey: "a1", name: "Lista de tintas", body: "branco" });

    expect((await workspace.findTasks({ userId: USER, text: "pintar" })).map((task) => task.name)).toEqual(["Pintar a sala"]);
    expect((await workspace.findTasks({ userId: USER, projectId: "p1" })).map((task) => task.name)).toEqual(["Pintar a sala"]);
    expect((await workspace.findTasks({ userId: USER })).map((task) => task.name).sort()).toEqual(["Pagar a conta", "Pintar a sala"]);
    expect((await workspace.findArtifacts({ userId: USER, text: "tintas" })).map((artifact) => artifact.name)).toEqual(["Lista de tintas"]);
    expect(await workspace.findArtifacts({ userId: OTHER_USER })).toEqual([]);
  });
});
