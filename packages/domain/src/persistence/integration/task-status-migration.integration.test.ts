import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0021` (ADR 0047) troca os status de tarefa de pessoa: `todo`, `toDefine`, `doing`, `inHold` e `missed`
 * viram `reserved`, sem datas, sem lembretes e solta da serie; `done`, `cancel` e as sem status ficam como estao. O
 * CHECK da coluna passa a aceitar so os quatro codigos (a tabela e reconstruida).
 */
const STATUS_MIGRATION = "0021_status_de_tarefa.sql";
const migrations = loadMigrations(APP_MIGRATIONS_DIR);
const index = migrations.findIndex((migration) => migration.name === STATUS_MIGRATION);

const OLD_STATUSES = ["todo", "toDefine", "doing", "inHold", "missed"] as const;

function databaseBefore(): DatabaseSync {
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('p1', 'user-1', 'diario', 1, 'wave');
    INSERT INTO recurrences (id, user_id, project_id, freq, time_of_day, starts_on, template) VALUES
      ('serie', 'user-1', 'p1', 'daily', '18:00', '2026-11-01', '{"status":"doing","name":"Alongar"}'),
      ('serie-todo', 'user-1', 'p1', 'daily', '18:00', '2026-11-01', '{"status":"todo","name":"Ler"}'),
      ('serie-sem', 'user-1', 'p1', 'daily', '18:00', '2026-11-01', '{"name":"Marcar"}');`);
  for (const status of OLD_STATUSES) {
    db.prepare(
      `INSERT INTO tasks (id, user_id, project_id, kind, status, name, started_at, estimated_finish_at, notify_offsets_minutes)
       VALUES (?, 'user-1', 'p1', 'common', ?, ?, '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z', '[15,60]')`,
    ).run(`t-${status}`, status, status);
  }
  db.exec(`
    INSERT INTO tasks (id, user_id, project_id, kind, status, name, started_at, estimated_finish_at, finished_at, notify_offsets_minutes) VALUES
      ('t-done', 'user-1', 'p1', 'common', 'done', 'done', '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z', '2026-11-02T11:00:00.000Z', '[15]'),
      ('t-cancel', 'user-1', 'p1', 'common', 'cancel', 'cancel', '2026-11-03T10:00:00.000Z', NULL, NULL, '[]'),
      ('t-ref', 'user-1', 'p1', 'common', NULL, 'ref', '2026-11-04T10:00:00.000Z', '2026-11-04T11:00:00.000Z', NULL, '[15,60]');
    INSERT INTO tasks (id, user_id, project_id, kind, status, name, estimated_finish_at, long_running) VALUES
      ('t-longa', 'user-1', 'p1', 'common', 'doing', 'longa', '2026-12-31T00:00:00.000Z', 1);
    -- Ocorrencias de serie: uma em aberto, outra feita.
    INSERT INTO tasks (id, user_id, project_id, kind, status, name, started_at, recurrence_id, occurrence_on, recurrence_detached) VALUES
      ('t-ocorrencia-aberta', 'user-1', 'p1', 'common', 'todo', 'oc1', '2026-11-05T10:00:00.000Z', 'serie', '2026-11-05', 0),
      ('t-ocorrencia-feita', 'user-1', 'p1', 'common', 'done', 'oc2', '2026-11-06T10:00:00.000Z', 'serie', '2026-11-06', 0);`);
  return db;
}

type Row = Record<string, string | number | null>;
const taskRow = (db: DatabaseSync, id: string) => db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Row;

describe("a migration dos cinco status de tarefa de pessoa", () => {
  test("todo e os status antigos viram reserved, sem datas e sem lembretes", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations });

    for (const status of OLD_STATUSES) {
      expect(taskRow(db, `t-${status}`)).toMatchObject({
        status: "reserved",
        started_at: null,
        estimated_finish_at: null,
        notify_offsets_minutes: "[]",
      });
    }
    // A tarefa longa tambem perde o prazo.
    expect(taskRow(db, "t-longa")).toMatchObject({ status: "reserved", estimated_finish_at: null, long_running: 1 });
  });

  test("done, cancel e as tarefas sem status ficam como estao", () => {
    const db = databaseBefore();
    const ids = ["t-done", "t-cancel", "t-ref", "t-ocorrencia-feita"];
    const before = ids.map((id) => taskRow(db, id));

    migrateDatabase(db, { migrations });

    // So a coluna nova (0031) aparece: o que nenhum agente criou e da pessoa.
    expect(ids.map((id) => taskRow(db, id))).toEqual(before.map((row) => ({ ...row, origin: "person" })));
  });

  test("a ocorrencia de serie que vira reserved fica solta, mas ocupa o dia", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations });

    expect(taskRow(db, "t-ocorrencia-aberta")).toMatchObject({
      status: "reserved",
      recurrence_id: "serie",
      occurrence_on: "2026-11-05",
      recurrence_detached: 1,
    });
    // O indice unico por dia continua de pe: a serie nao recria a ocorrencia.
    expect(() =>
      db
        .prepare(
          "INSERT INTO tasks (id, user_id, project_id, kind, name, recurrence_id, occurrence_on) VALUES ('de-novo', 'user-1', 'p1', 'common', 'x', 'serie', '2026-11-05')",
        )
        .run(),
    ).toThrow();
  });

  test("o molde de serie com status antigo vira todo; os outros ficam", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations });

    const template = (id: string) =>
      JSON.parse((db.prepare("SELECT template FROM recurrences WHERE id = ?").get(id) as { template: string }).template);
    expect(template("serie")).toEqual({ status: "todo", name: "Alongar" });
    expect(template("serie-todo")).toEqual({ status: "todo", name: "Ler" });
    expect(template("serie-sem")).toEqual({ name: "Marcar" });
  });

  test("o CHECK aceita so NULL, todo, reserved, done e cancel", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations });
    const insert = (status: string | null) =>
      db
        .prepare("INSERT INTO tasks (id, user_id, project_id, kind, status, name) VALUES (?, 'user-1', 'p1', 'common', ?, 'n')")
        .run(`novo-${status}`, status);

    for (const status of ["todo", "reserved", "done", "cancel", null]) expect(() => insert(status)).not.toThrow();
    for (const status of ["toDefine", "doing", "inHold", "missed", "outro"]) expect(() => insert(status)).toThrow();
  });

  test("os indices de tasks voltam, o tracked inclusive, e as chaves estrangeiras seguem de pe", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations });

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes).toEqual([
      "tasks_agenda_idx",
      "tasks_created_by_run_idx",
      "tasks_idempotency_key_unique",
      "tasks_project_idx",
      "tasks_recurrence_occurrence_unique",
      "tasks_tracked_idx",
      "tasks_user_live_idx",
    ]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
