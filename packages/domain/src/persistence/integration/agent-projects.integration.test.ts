import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, type EntityBatchWriter, ProjectValidationError, type AgentChangesInput } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { insertProject } from "../projects/insert-project";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../recurrences/repositories/sqlite-recurrence.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { OTHER_USER, USER, countRows, selectRows, textArtifact, trackedTask } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * O projeto citado pelo nome no lote do agente (ADR 0028, `ProjectPlan`): um nome que a pessoa ja tem vale o projeto dele; um
 * nome novo vira um projeto gravado no mesmo lote, e se o lote falha nenhum projeto sobra.
 */
describe("o projeto por nome no lote do agente", () => {
  let ctx: SqliteTestContext;
  let workspace: AgentWorkspace;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;

  const build = (batchWriter: EntityBatchWriter = new SqliteEntityBatchWriter(ctx.db)) =>
    new AgentWorkspace({
      tasks,
      artifacts,
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      recurrences: new SqliteRecurrenceRepository(ctx.db),
      batchWriter,
      clock: () => new Date("2026-11-04T15:00:00.000Z"),
    });

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    artifacts = new SqliteArtifactRepository(ctx.db);
    workspace = build();
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const apply = (key: string, changes: Partial<Omit<AgentChangesInput, "origin">>, flow = workspace) =>
    flow.applyChanges({ userId: USER, runId: "run-1", writeKey: (slot) => `${key}:${slot}`, origin: "model", ...changes });
  const projectNamed = (name: string, userId = USER) =>
    selectRows<{ id: string; name: string; personal: number }>(
      ctx.db, "SELECT id, name, personal FROM projects WHERE user_id = $1 AND lower(name) = lower($2)", [userId, name],
    );
  const projectOfTask = async (id: string) => (await tasks.findById(id))?.projectId;

  test("um nome novo cria o projeto no mesmo lote e a tarefa, a nota e a serie nascem nele", async () => {
    const result = await apply("call-1", {
      tasks: [{ name: "Reservar passagem", project: "Viagem ao Chile" }, { name: "Passaporte", subtaskOf: 0 }],
      notes: [{ name: "Roteiro", content: "dia 1", project: "viagem ao chile" }],
      series: [{ name: "Guardar dinheiro", frequency: "monthly", monthDay: 5, project: "Viagem ao Chile" }],
    });

    const [project, ...extra] = await projectNamed("Viagem ao Chile");
    expect(extra).toEqual([]);
    expect(project).toMatchObject({ name: "Viagem ao Chile", personal: 0 });
    expect(result.createdProjects).toEqual([{ id: project?.id, name: "Viagem ao Chile" }]);
    expect(await projectOfTask(result.taskIds[0] as string)).toBe(project?.id);
    // A subtarefa sem projeto proprio fica no da principal.
    expect(await projectOfTask(result.taskIds[1] as string)).toBe(project?.id);
    expect((await artifacts.findById(result.noteIds[0] as string))?.projectId).toBe(project?.id);
    const [seriesId] = result.seriesIds as [string];
    expect((await new SqliteRecurrenceRepository(ctx.db).findById(seriesId))?.template).toMatchObject({ projectId: project?.id });
  });

  test("um projeto que a pessoa ja tem e achado sem distinguir caixa, acento nem o prefixo projeto", async () => {
    await ctx.db.transaction((tx) => insertProject(tx, { id: "p-edu", userId: USER, name: "Educação", personal: false }));

    const result = await apply("call-1", { tasks: [{ name: "Estudar", project: "projeto educacao" }] });

    expect(result.createdProjects).toEqual([]);
    expect(await projectOfTask(result.taskIds[0] as string)).toBe("p-edu");
    expect(await projectNamed("Educação")).toHaveLength(1);
  });

  test("o projeto de outro usuario nao e achado: o nome vira um projeto novo do dono da chamada", async () => {
    await ctx.db.transaction((tx) => insertProject(tx, { id: "p-theirs", userId: OTHER_USER, name: "Casa", personal: false }));
    const result = await apply("call-1", { tasks: [{ name: "Pintar", project: "Casa" }] });
    expect(await projectOfTask(result.taskIds[0] as string)).not.toBe("p-theirs");
    expect(await projectNamed("Casa")).toHaveLength(1);
  });

  test("a edicao move a tarefa e o artefato para o projeto novo", async () => {
    const task = await tasks.save(trackedTask(USER, "Minha"));
    const note = await artifacts.save(textArtifact(USER, "nota"));

    const result = await apply("call-1", {
      taskEdits: [{ id: task.id, project: "Reforma" }],
      artifactEdits: [{ id: note.id, project: "Reforma" }],
    });

    const [project] = await projectNamed("Reforma");
    expect(result.createdProjects).toEqual([{ id: project?.id, name: "Reforma" }]);
    expect(await projectOfTask(task.id)).toBe(project?.id);
    expect((await artifacts.findById(note.id))?.projectId).toBe(project?.id);
  });

  test("o lote e atomico: uma falha depois de tudo gravado nao deixa projeto nenhum", async () => {
    const writer = new SqliteEntityBatchWriter(ctx.db);
    const failing = build({
      commit: (batch) => writer.commit({ ...batch, afterWrite: async () => { throw new Error("boom"); } }),
    });
    // O `diario` nasce na primeira leitura do catalogo; o que nao pode existir e o projeto do nome dito.
    await expect(apply("call-1", { tasks: [{ name: "Reservar", project: "Viagem ao Chile" }] }, failing)).rejects.toThrow("boom");

    expect(await projectNamed("Viagem ao Chile")).toEqual([]);
    expect(await countRows(ctx.db, "tasks")).toBe(0);
    // Sem a falha a mesma chamada grava, com o projeto.
    await apply("call-1", { tasks: [{ name: "Reservar", project: "Viagem ao Chile" }] });
    expect(await projectNamed("Viagem ao Chile")).toHaveLength(1);
  });

  test("uma entidade recusada pelo dominio derruba o lote e o projeto novo nao fica", async () => {
    await expect(
      apply("call-1", { tasks: [{ name: "Reservar", project: "Viagem ao Chile" }], notes: [{ name: "x", content: "y", taskId: "nao-existe" }] }),
    ).rejects.toThrow(/not found/i);
    expect(await projectNamed("Viagem ao Chile")).toEqual([]);
  });

  test("o worker atrasado: a mesma chamada, so de edicao, aplicada duas vezes, deixa um projeto so", async () => {
    const task = await tasks.save(trackedTask(USER, "Minha"));
    const edit = () => apply("call-1", { taskEdits: [{ id: task.id, project: "Reforma" }] });

    const first = await edit();
    const late = await edit();

    expect(first.createdProjects).toHaveLength(1);
    expect(late.createdProjects).toEqual([]);
    // A repeticao so conta a tarefa como tocada: nada foi gravado.
    expect(late.touched).toMatchObject([{ kind: "task", id: task.id, operation: "update" }]);
    expect(await projectNamed("Reforma")).toHaveLength(1);
    expect((await tasks.findById(task.id))?.revision).toBe(2);
  });

  test("a corrida pelo mesmo nome: o lote volta inteiro, e uma nova leitura acha o projeto que ficou", async () => {
    const task = await tasks.save(trackedTask(USER, "Minha"));
    const writer = new SqliteEntityBatchWriter(ctx.db);
    let raced = false;
    const racing = build({
      commit: async (batch) => {
        // Outra chamada cria o projeto entre ler o catalogo e gravar.
        if (!raced) {
          raced = true;
          await ctx.db.transaction((tx) => insertProject(tx, { id: "p-race", userId: USER, name: "Reforma", personal: false }));
        }
        return writer.commit(batch);
      },
    });

    const result = await apply("call-1", { taskEdits: [{ id: task.id, project: "Reforma" }] }, racing);

    expect(result.createdProjects).toEqual([]);
    expect(await projectOfTask(task.id)).toBe("p-race");
    expect(await projectNamed("Reforma")).toHaveLength(1);
  });

  test("projectId e project juntos, ou um nome que nao serve, sao recusados", async () => {
    await expect(apply("c", { tasks: [{ name: "x", project: "A", projectId: "p" }] })).rejects.toThrow(/not both/i);
    await expect(apply("c", { tasks: [{ name: "x", project: "y".repeat(61) }] })).rejects.toBeInstanceOf(ProjectValidationError);
    expect(await countRows(ctx.db, "tasks")).toBe(0);
  });

  test("um projeto planejado nao e confundido com um id que nao existe", async () => {
    await expect(apply("c", { tasks: [{ name: "x", projectId: "nao-existe" }] })).rejects.toThrow();
  });
});
