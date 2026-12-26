import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { DataOrigin } from "@repo/contracts/data-origin";
import { AgentWorkspace, Artifact, EMPTY_FOOD_TOTALS, Recurrence, Task } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteCustomTypeRepository } from "../artifacts/repositories/sqlite-custom-type.repository";
import { APP_MIGRATIONS_DIR } from "../database/app-database";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../recurrences/repositories/sqlite-recurrence.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { USER } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";
import { buildOccurrence, resolveTemplate } from "../../recurrences/services/recurrence-templates";

/** De onde veio o conteudo de tarefas, artefatos e series (spec #534, #539, ADR 0082). */
describe("a origem do conteudo em app.db", () => {
  let ctx: SqliteTestContext;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;
  let recurrences: SqliteRecurrenceRepository;
  let customTypes: SqliteCustomTypeRepository;
  let writer: SqliteEntityBatchWriter;
  let workspace: AgentWorkspace;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    artifacts = new SqliteArtifactRepository(ctx.db);
    recurrences = new SqliteRecurrenceRepository(ctx.db);
    customTypes = new SqliteCustomTypeRepository(ctx.db);
    writer = new SqliteEntityBatchWriter(ctx.db);
    workspace = new AgentWorkspace({
      tasks,
      artifacts,
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      recurrences,
      customTypes,
      batchWriter: writer,
    });
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const originOf = async (table: "tasks" | "artifacts" | "recurrences", id: string) =>
    (await ctx.query<{ origin: DataOrigin }>(`SELECT origin FROM ${table} WHERE id = $1`, [id])).rows[0]?.origin;

  async function task(origin: DataOrigin, fields: Partial<Parameters<typeof Task.create>[0]> = {}): Promise<Task> {
    const entity = Task.create({ userId: USER, name: "Ligar", description: "texto", status: "todo", ...fields });
    await writer.commit({ userId: USER, origin, tasks: [{ op: "create", entity }], artifacts: [] });
    return (await tasks.findById(entity.id)) as Task;
  }

  async function edit(current: Task, origin: DataOrigin, changes: Parameters<Task["revise"]>[0]): Promise<DataOrigin | undefined> {
    await writer.commit({ userId: USER, origin, tasks: [{ op: "update", entity: current.revise(changes), expectedRevision: current.revision }], artifacts: [] });
    return originOf("tasks", current.id);
  }

  async function note(origin: DataOrigin): Promise<Artifact> {
    const entity = Artifact.create({ userId: USER, name: "Nota", type: "text", data: { body: "de fora" } });
    await writer.commit({ userId: USER, origin, tasks: [], artifacts: [{ op: "create", entity }] });
    return (await artifacts.findById(entity.id)) as Artifact;
  }

  async function editNote(current: Artifact, origin: DataOrigin, changes: Parameters<Artifact["revise"]>[0]) {
    await writer.commit({ userId: USER, origin, tasks: [], artifacts: [{ op: "update", entity: current.revise(changes), expectedRevision: current.revision }] });
    return originOf("artifacts", current.id);
  }

  test("o registro nasce com a classe de quem grava, e a leitura a devolve", async () => {
    for (const origin of ["person", "model", "tool"] as const) {
      expect((await task(origin)).origin).toBe(origin);
      expect((await note(origin)).origin).toBe(origin);
    }
  });

  test("a edicao de um agente nunca melhora a classe, e herda a dele", async () => {
    expect(await edit(await task("tool"), "model", { name: "Outro" })).toBe("tool");
    expect(await edit(await task("person"), "model", { startedAt: new Date("2027-01-02T12:00:00Z") })).toBe("model");
    expect(await edit(await task("model"), "tool", { name: "Outro" })).toBe("tool");
    expect(await editNote(await note("tool"), "model", { data: { body: "resumido" } })).toBe("tool");
  });

  test("a pessoa so devolve a 'person' escrevendo o conteudo", async () => {
    // Campo que nao e conteudo: mover a data, marcar feito, renomear quem tem descricao; o formulario reenvia o texto igual.
    expect(await edit(await task("tool"), "person", { startedAt: new Date("2027-01-02T12:00:00Z"), description: "texto" })).toBe("tool");
    expect(await edit(await task("tool"), "person", { status: "done" })).toBe("tool");
    expect(await edit(await task("tool"), "person", { name: "Meu nome" })).toBe("tool");
    expect(await edit(await task("model"), "person", { status: "done" })).toBe("model");
    expect(await edit(await task("tool"), "person", { description: "o meu texto" })).toBe("person");
    // Sem descricao, o conteudo e o nome.
    expect(await edit(await task("tool", { description: "" }), "person", { name: "Meu nome" })).toBe("person");

    expect(await editNote(await note("tool"), "person", { name: "Titulo", data: { body: "de fora" } })).toBe("tool");
    expect(await editNote(await note("tool"), "person", { data: { body: "escrito por mim" } })).toBe("person");
  });

  test("a copia de um alimento herda a classe do original", async () => {
    const food = Artifact.create({ userId: USER, type: "food", name: "Pao", data: { description: "pao", items: [], totals: { ...EMPTY_FOOD_TOTALS } } });
    await writer.commit({ userId: USER, origin: "tool", tasks: [], artifacts: [{ op: "create", entity: food }] });
    const copy = ((await artifacts.findById(food.id)) as Artifact).copyForTask(USER);
    await writer.commit({ userId: USER, origin: "person", tasks: [], artifacts: [{ op: "create", entity: copy }] });
    expect(await originOf("artifacts", copy.id)).toBe("tool");
  });

  test("as ocorrencias de uma serie herdam a classe dela, e a edicao da pessoa segue a mesma regra", async () => {
    const rule = { frequency: "daily", interval: 1, timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2027-01-01" } as const;
    const series = Recurrence.create({ userId: USER, rule: { ...rule }, template: { ...resolveTemplate(USER, { name: "Ler", description: "de fora" }, { ...rule }) } });
    await writer.commit({ userId: USER, origin: "tool", tasks: [], artifacts: [], recurrences: [series] });
    let stored = (await recurrences.findById(series.id)) as Recurrence;
    expect(stored.origin).toBe("tool");

    await recurrences.materialize(stored.materializedUntil("2027-01-02"), [buildOccurrence(stored, "2027-01-02")]);
    const occurrence = await ctx.query<{ origin: string }>("SELECT origin FROM tasks WHERE recurrence_id = $1", [series.id]);
    expect(occurrence.rows).toEqual([{ origin: "tool" }]);

    stored = (await recurrences.findById(series.id)) as Recurrence;
    await recurrences.update(stored.revise({ rule: { timeOfDay: "08:00" } }), USER, stored.revision, "2027-01-01", undefined, "person");
    expect(await originOf("recurrences", series.id)).toBe("tool");
    stored = (await recurrences.findById(series.id)) as Recurrence;
    await recurrences.update(stored.revise({ template: { ...stored.template, description: "minha" } }), USER, stored.revision, "2027-01-01", undefined, "person");
    expect(await originOf("recurrences", series.id)).toBe("person");
  });

  test("o agente cria e edita com a classe que a execucao tem", async () => {
    const created = await workspace.createTask({ userId: USER, runId: "r1", idempotencyKey: "k1", name: "a", origin: "tool" });
    expect(await originOf("tasks", created.task.id)).toBe("tool");
    await workspace.updateTask({ userId: USER, id: created.task.id, name: "b", origin: "model" });
    expect(await originOf("tasks", created.task.id)).toBe("tool");

    const saved = await workspace.createArtifact({ userId: USER, runId: "r1", idempotencyKey: "a1", name: "n", body: "b", origin: "model" });
    expect(await originOf("artifacts", saved.artifact.id)).toBe("model");
    await workspace.updateArtifact({ userId: USER, id: saved.artifact.id, content: "c", origin: "tool" });
    expect(await originOf("artifacts", saved.artifact.id)).toBe("tool");

    const batch = await workspace.applyChanges({ userId: USER, runId: "r1", origin: "tool", writeKey: (slot) => `w${slot}`, tasks: [{ name: "lote" }], notes: [{ name: "nota", content: "x" }] });
    expect(await originOf("tasks", batch.taskIds[0] as string)).toBe("tool");
    expect(await originOf("artifacts", batch.noteIds[0] as string)).toBe("tool");
    expect(batch.touched.map((entry) => entry.origin)).toEqual(["tool", "tool"]);
  });

  test("os tipos e registros da pessoa seguem a mesma origem, e a leitura os devolve", async () => {
    const definition = { name: "Escalada", icon: "mountain" as const, hue: 28, fields: [{ key: "data", label: "Data", type: "date" as const }], layout: [{ type: "facts" as const, items: ["data"] }] };
    const created = await workspace.custom!.createType({ userId: USER, runId: "r1", idempotencyKey: "t1", name: "Inicio", values: { data: "2026-12-20" }, definition, origin: "model" });
    const typeOrigin = async (id: string) => (await ctx.query<{ origin: DataOrigin }>("SELECT origin FROM artifact_types WHERE id = $1", [id])).rows[0]?.origin;
    expect(await typeOrigin(created.type.id)).toBe("model");
    expect(await originOf("artifacts", created.record.id)).toBe("model");

    await workspace.custom!.updateType({ userId: USER, id: created.type.id, changes: { hue: 30 }, origin: "tool" });
    expect(await typeOrigin(created.type.id)).toBe("tool");
    await workspace.custom!.updateType({ userId: USER, id: created.type.id, changes: { hue: 31 }, origin: "model" });
    expect(await typeOrigin(created.type.id)).toBe("tool");

    const saved = await workspace.custom!.createRecord({ userId: USER, runId: "r1", idempotencyKey: "t2", typeId: created.type.id, name: "Outro", values: { data: "2026-12-21" }, origin: "tool" });
    expect(await originOf("artifacts", saved.record.id)).toBe("tool");
    await workspace.custom!.updateRecord({ userId: USER, id: saved.record.id, values: { data: "2026-12-22" }, origin: "model" });
    expect(await originOf("artifacts", saved.record.id)).toBe("tool");
    expect((await customTypes.find(USER, created.type.id))?.origin).toBe("tool");
  });
});

describe("a migration da origem", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === "0031_origem_do_conteudo.sql");

  test("o que ja existe recebe 'model' quando tem execucao de criacao e 'person' quando nao tem", () => {
    expect(index).toBeGreaterThan(0);
    const db = new DatabaseSync(":memory:");
    migrateDatabase(db, { migrations: migrations.slice(0, index) });
    db.exec(`
      INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('d1', 'u', 'diario', 1, 'wave');
      INSERT INTO recurrences (id, user_id, project_id, freq, time_of_day, time_zone, starts_on, template) VALUES
        ('s-agente', 'u', 'd1', 'daily', '07:00', 'UTC', '2027-01-01', '{}'), ('s-pessoa', 'u', 'd1', 'daily', '07:00', 'UTC', '2027-01-01', '{}');
      INSERT INTO tasks (id, user_id, project_id, kind, status, name, created_by_run_id, recurrence_id, occurrence_on) VALUES
        ('t-agente', 'u', 'd1', 'common', 'todo', 'a', 'run-1', NULL, NULL), ('t-pessoa', 'u', 'd1', 'common', 'todo', 'a', NULL, NULL, NULL),
        ('o1', 'u', 'd1', 'common', 'todo', 'a', 'run-1', 's-agente', '2027-01-01'), ('o2', 'u', 'd1', 'common', 'todo', 'a', NULL, 's-agente', '2027-01-02');
      INSERT INTO artifacts (id, user_id, project_id, type, name, data, created_by_run_id) VALUES
        ('a-agente', 'u', 'd1', 'text', 'n', '{"body":"a"}', 'run-1'), ('a-pessoa', 'u', 'd1', 'text', 'n', '{"body":"a"}', NULL);`);

    migrateDatabase(db, { migrations });

    const origins = (sql: string) => Object.fromEntries((db.prepare(sql).all() as { id: string; origin: string }[]).map((row) => [row.id, row.origin]));
    expect(origins("SELECT id, origin FROM tasks")).toEqual({ "t-agente": "model", "t-pessoa": "person", o1: "model", o2: "model" });
    expect(origins("SELECT id, origin FROM artifacts WHERE id LIKE 'a-%'")).toEqual({ "a-agente": "model", "a-pessoa": "person" });
    expect(origins("SELECT id, origin FROM recurrences")).toEqual({ "s-agente": "model", "s-pessoa": "person" });
  });

  test("os tipos da pessoa que ja existem recebem 'model' quando tem execucao de criacao", () => {
    const db = new DatabaseSync(":memory:");
    const customIndex = migrations.findIndex((migration) => migration.name === "0030_tipos_de_artefato_da_pessoa.sql");
    const lastIndex = migrations.findIndex((migration) => migration.name === "0032_origem_dos_tipos_da_pessoa.sql");
    migrateDatabase(db, { migrations: migrations.slice(0, lastIndex) });
    db.exec(`
      INSERT INTO artifact_types (id, user_id, name, icon, hue, fields, layout, created_by_run_id) VALUES
        ('tipo-agente', 'u', 'Escalada', 'star', 20, '[]', '[]', 'run-1'),
        ('tipo-pessoa', 'u', 'Contas', 'star', 40, '[]', '[]', NULL);`);
    migrateDatabase(db, { migrations });
    const origins = Object.fromEntries((db.prepare("SELECT id, origin FROM artifact_types").all() as { id: string; origin: string }[]).map((row) => [row.id, row.origin]));
    expect(origins).toEqual({ "tipo-agente": "model", "tipo-pessoa": "person" });
    expect(customIndex).toBeGreaterThan(0);
  });
});
