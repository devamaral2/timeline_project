import { AgentWorkspace } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteRecurrenceRepository, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createDomainCapability } from "../../domain-capability/domain-capability";
import { loadWriteContext, WRITE_CONTEXT_LIMITS } from "./write-context";

/** O contexto curto do agente de escrita sobre o `app.db` de verdade: o que entra, o que fica de fora e o dono. */
const origins = { current: async () => "model" as const, markOutsideRead: async () => {} };
let app: SqliteTestContext;
let workspace: AgentWorkspace;

const NOW = new Date("2026-12-12T15:00:00.000Z"); // 12h em Sao Paulo
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 11, day, hour + 3, 0, 0)).toISOString();

beforeAll(async () => {
  app = await createSqliteTestContext();
  const recurrences = new SqliteRecurrenceRepository(app.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    recurrences,
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES
      ('PA1', 'user-a', 'diario', 1, 'wave'), ('PA2', 'user-a', 'Casa', 0, 'wave'), ('PB1', 'user-b', 'diario', 1, 'wave');
  `);
});

const task = (id: string, userId: string, fields: { name: string; status?: string; startedAt?: string; finishedAt?: string; longRunning?: number }) =>
  app.database.handle
    .prepare(
      `INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at, estimated_finish_at, long_running) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, userId === "user-a" ? "PA1" : "PB1", userId, "common", fields.status ?? null, fields.name, fields.startedAt ?? null, fields.finishedAt ?? null, fields.longRunning ?? 0);

describe("loadWriteContext", () => {
  test("tarefas de ontem, hoje e amanha e as acompanhadas em aberto ou reservadas entram; depois de amanha, concluidas, canceladas e de outro usuario ficam de fora", async () => {
    task("T-yesterday", "user-a", { name: "Ontem", startedAt: at(11, 10) });
    task("T-today", "user-a", { name: "Hoje", startedAt: at(12, 9) });
    task("T-tomorrow", "user-a", { name: "Amanha", startedAt: at(13, 9) });
    task("T-later", "user-a", { name: "Depois de amanha", startedAt: at(14, 9) });
    task("T-before", "user-a", { name: "Anteontem", startedAt: at(10, 9) });
    task("T-open", "user-a", { name: "Pagar o aluguel", status: "todo" });
    task("T-reserved", "user-a", { name: "Guardada para depois", status: "reserved" });
    task("T-done", "user-a", { name: "Ja feito", status: "done" });
    task("T-cancel", "user-a", { name: "Cancelada", status: "cancel" });
    task("T-other", "user-b", { name: "Do outro", startedAt: at(12, 9) });

    const context = await loadWriteContext({ database: app.db, userId: "user-a", now: NOW });

    expect(context.tasks.map((candidate) => candidate.name).sort()).toEqual(["Amanha", "Guardada para depois", "Hoje", "Ontem", "Pagar o aluguel"]);
    // A tarefa acompanhada leva o `status`; a que so marca horario, nao. Os horarios saem na hora local.
    expect(context.tasks.find((candidate) => candidate.name === "Hoje")).toEqual({
      id: "T-today", name: "Hoje", kind: "common", startedAt: "2026-12-12T09:00:00-03:00",
    });
    expect(context.tasks.find((candidate) => candidate.name === "Pagar o aluguel")).toMatchObject({ status: "todo" });
  });

  test("os projetos da pessoa vem pelo nome, e so os dela", async () => {
    const context = await loadWriteContext({ database: app.db, userId: "user-a", now: NOW });
    expect(context.projects.sort()).toEqual(["Casa", "diario"]);
  });

  test("a lista de tarefas acompanhadas e curta, a mais recente primeiro", async () => {
    for (let index = 0; index < WRITE_CONTEXT_LIMITS.tracked + 5; index += 1) task(`TT${index}`, "user-a", { name: `Tarefa ${index}`, status: "todo" });
    const context = await loadWriteContext({ database: app.db, userId: "user-a", now: NOW });
    expect(context.tasks).toHaveLength(WRITE_CONTEXT_LIMITS.tracked);
  });

  test("artefatos de texto, alimento, sono e treino do usuario entram, com o inicio do texto; os de outro e os apagados nao", async () => {
    const insert = app.database.handle.prepare(
      `INSERT INTO artifacts (id, user_id, project_id, type, name, data, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run("A-note", "user-a", "PA1", "text", "Lista de compras", JSON.stringify({ body: "leite, pao e ovos" }), null);
    insert.run("A-training", "user-a", "PA1", "training", "Treino", JSON.stringify({ workouts: [], caloriesBurned: 0 }), null);
    insert.run("A-deleted", "user-a", "PA1", "text", "Apagada", JSON.stringify({ body: "x" }), "2026-12-01T00:00:00.000Z");
    insert.run("A-other", "user-b", "PB1", "text", "Do outro", JSON.stringify({ body: "x" }), null);

    const context = await loadWriteContext({ database: app.db, userId: "user-a", now: NOW });

    expect(context.artifacts.map((candidate) => candidate.id).sort()).toEqual(["A-note", "A-training"]);
    expect(context.artifacts.find((candidate) => candidate.id === "A-note")).toEqual({
      id: "A-note", name: "Lista de compras", artifactType: "text", text: "leite, pao e ovos",
    });
  });

  test("a serie que existe chega com o id e a cadencia no vocabulario da ferramenta (weekdays, timeOfDay)", async () => {
    const capability = createDomainCapability({ workspace, userId: "user-a", runId: "run-1", origins });
    const apply = capability.tools?.find((tool) => tool.name === "apply_changes");
    await apply?.execute(
      "call-1",
      { series: [{ name: "Corrida", kind: "training", frequency: "weekly", weekdays: ["mon", "wed"], timeOfDay: "07:00", durationMinutes: 60 }] } as never,
      new AbortController().signal,
    );

    const context = await loadWriteContext({ database: app.db, userId: "user-a", now: new Date() });
    const other = await loadWriteContext({ database: app.db, userId: "user-b", now: new Date() });

    expect(context.series).toHaveLength(1);
    expect(context.series[0]).toMatchObject({
      name: "Corrida", frequency: "weekly", interval: 1, weekdays: ["mon", "wed"], timeOfDay: "07:00", durationMinutes: 60,
    });
    expect(context.series[0]?.id).toEqual(expect.any(String));
    expect(other.series).toEqual([]);
  });
});
