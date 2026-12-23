import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

const CUSTOM_TYPES = "0030_tipos_de_artefato_da_pessoa.sql";

/** A migration `0027` reconstroi `artifacts` para o tipo `custom` entrar no CHECK (ADR 0074): nada do que existia pode mudar. */
describe("a migration dos tipos da pessoa", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === CUSTOM_TYPES);
  const allRows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();
  const shape = (db: DatabaseSync) => ({
    columns: db.prepare("SELECT name, type, \"notnull\", dflt_value, pk FROM pragma_table_info('artifacts') ORDER BY name").all(),
    indexes: db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'artifacts' AND sql IS NOT NULL ORDER BY name").all()
      .map((row) => ({ name: row.name, sql: String(row.sql).replace(/\s+/g, " ") })),
  });

  function databaseBefore(): DatabaseSync {
    expect(index).toBeGreaterThan(0);
    const db = new DatabaseSync(":memory:");
    migrateDatabase(db, { migrations: migrations.slice(0, index) });
    db.exec(`
      INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('d1', 'user-1', 'diario', 1, 'wave');
      INSERT INTO artifacts (id, user_id, project_id, type, name, data, revision, model, created_by_run_id, idempotency_key, bookmarked_at, updated_at) VALUES
        ('noite', 'user-1', 'd1', 'sleep', 'Noite', '{"score":80}', 4, '{"provider":"openai","model":"m"}', 'run-1', 'chave-1', '2026-12-15T10:00:00.000Z', '2026-12-15T09:00:00.000Z'),
        ('apagada', 'user-1', 'd1', 'text', 'Fora', '{"body":"a"}', 2, NULL, NULL, NULL, NULL, '2026-12-14T09:00:00.000Z');
      UPDATE artifacts SET deleted_at = '2026-12-16T00:00:00.000Z' WHERE id = 'apagada';
      INSERT INTO tasks (id, user_id, project_id, name, kind) VALUES ('t1', 'user-1', 'd1', 'Dormir', 'sleep');
      INSERT INTO task_artifact_relation (task_id, artifact_id, relation) VALUES ('t1', 'noite', 'creates');`);
    return db;
  }

  test("os artefatos, os vinculos, as colunas e os indices ficam iguais", () => {
    const db = databaseBefore();
    const before = { artifacts: allRows(db, "artifacts"), links: allRows(db, "task_artifact_relation"), shape: shape(db) };

    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    expect(allRows(db, "artifacts")).toEqual(before.artifacts);
    expect(allRows(db, "task_artifact_relation")).toEqual(before.links);
    const after = shape(db);
    expect(after.columns).toEqual(before.shape.columns);
    expect(after.indexes.filter((item) => item.name !== "artifacts_custom_type_idx")).toEqual(before.shape.indexes);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("o registro de um tipo da pessoa entra, um tipo inventado nao, e o nome do tipo nao se repete", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });
    const artifact = db.prepare("INSERT INTO artifacts (id, user_id, project_id, type, name, data) VALUES (?, 'user-1', 'd1', ?, 'Registro', '{}')");
    artifact.run("registro", "custom");
    expect(() => artifact.run("outro", "holograma")).toThrow(/CHECK/);

    const type = db.prepare("INSERT INTO artifact_types (id, user_id, name, icon, hue, fields, layout) VALUES (?, ?, ?, 'star', 20, '[]', '[]')");
    type.run("a", "user-1", "Escalada");
    type.run("b", "user-2", "Escalada");
    expect(() => type.run("c", "user-1", "escalada")).toThrow(/UNIQUE/);
  });
});
