import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

const migrations = loadMigrations(APP_MIGRATIONS_DIR);
const index = migrations.findIndex((migration) => migration.name === "0048_pagina_da_web.sql");

const shape = (db: DatabaseSync) => ({
  columns: db.prepare("SELECT name, type, \"notnull\", dflt_value, pk FROM pragma_table_info('artifacts') ORDER BY name").all(),
  indexes: db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'artifacts' AND sql IS NOT NULL ORDER BY name").all()
    .map((row) => ({ name: row.name, sql: String(row.sql).replace(/\s+/g, " ") })),
});
const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();

test("só a página da Leitura diária muda de tipo; o resto, os vínculos, as colunas e os índices ficam iguais", () => {
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('d1', 'user-1', 'diario', 1, 'wave');
    INSERT INTO artifacts (id, user_id, project_id, type, name, data, revision, model, created_by_run_id, idempotency_key, bookmarked_at, origin, updated_at) VALUES
      ('pagina', 'user-1', 'd1', 'text', 'Juros', '{"body":"Fonte: [Jornal](https://jornal.example/a) · Ana\\n\\nTexto"}', 3, NULL, 'run-1', 'chave-1', '2026-12-15T10:00:00.000Z', 'person', '2026-12-15T09:00:00.000Z'),
      ('video', 'user-1', 'd1', 'text', 'Video', '{"body":"Fonte: [YouTube](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\\n\\nOi"}', 1, NULL, NULL, NULL, NULL, 'person', '2026-12-15T09:00:00.000Z'),
      ('pagina-2', 'user-1', 'd1', 'text', 'Site', '{"body":"Fonte: [Site](https://site.example/c)"}', 1, NULL, NULL, NULL, NULL, 'person', '2026-12-15T09:00:00.000Z'),
      ('nota', 'user-1', 'd1', 'text', 'Nota', '{"body":"O que achei"}', 1, NULL, NULL, NULL, NULL, 'model', '2026-12-15T09:00:00.000Z'),
      ('solta', 'user-1', 'd1', 'text', 'Solta', '{"body":"Fonte: [Jornal](https://jornal.example/b)"}', 1, NULL, NULL, NULL, NULL, 'person', '2026-12-15T09:00:00.000Z');
    INSERT INTO tasks (id, user_id, project_id, name, kind) VALUES ('leitura', 'user-1', 'd1', 'Leitura diária', 'common'), ('leitura-2', 'user-1', 'd1', 'LEITURA Diaria', 'common'), ('outra', 'user-1', 'd1', 'Outra', 'common');
    INSERT INTO task_artifact_relation (task_id, artifact_id, relation) VALUES
      ('leitura', 'pagina', 'creates'), ('leitura', 'video', 'creates'), ('leitura', 'nota', 'uses'), ('leitura-2', 'pagina-2', 'creates'), ('outra', 'solta', 'creates');`);
  const before = { artifacts: rows(db, "artifacts"), links: rows(db, "task_artifact_relation"), shape: shape(db) };

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  expect(rows(db, "artifacts")).toEqual(before.artifacts.map((row) => (row.id === "pagina" || row.id === "pagina-2" ? { ...row, type: "web_page" } : row)));
  expect(rows(db, "task_artifact_relation")).toEqual(before.links);
  expect(shape(db)).toEqual(before.shape);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(() => db.exec("UPDATE artifacts SET type = 'web_clip' WHERE id = 'nota'")).toThrow(/CHECK/);
});
