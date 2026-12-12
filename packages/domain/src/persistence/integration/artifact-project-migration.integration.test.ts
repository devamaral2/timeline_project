import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/** A migration `0004_projeto_no_artefato` da um projeto a cada artefato com dono que ja existia (ADR 0028). */
test("a migration do projeto no artefato segue a tarefa que o criou, usa o diario e cria o que falta", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0004_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal) VALUES ('d1', 'user-1', 'diario', 1), ('casa', 'user-1', 'Casa', 0);
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES
      ('t1', 'user-1', 'casa', 'human', 'common', 'todo', 'Pintar');
    INSERT INTO artifacts (id, user_id, type, name, data) VALUES
      ('criado', 'user-1', 'text', 'Tintas', '{"body":"a"}'),
      ('usado', 'user-1', 'text', 'Solto', '{"body":"b"}'),
      ('outro', 'user-2', 'text', 'De quem nao tem projeto', '{"body":"c"}'),
      ('global', NULL, 'food', 'Arroz', '{}');
    INSERT INTO task_artifact_relation (task_id, artifact_id, relation, position) VALUES
      ('t1', 'criado', 'creates', 0), ('t1', 'usado', 'uses', 1);`);

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const rows = db.prepare(`
    SELECT a.id AS id, p.name AS project, p.user_id AS owner FROM artifacts a
    LEFT JOIN projects p ON p.id = a.project_id
    WHERE a.id IN ('criado', 'usado', 'outro', 'global') ORDER BY a.id`).all();
  expect(rows.map((row) => ({ ...(row as object) }))).toEqual([
    { id: "criado", project: "Casa", owner: "user-1" },
    { id: "global", project: null, owner: null },
    { id: "outro", project: "diario", owner: "user-2" },
    { id: "usado", project: "diario", owner: "user-1" },
  ]);
  const created = db.prepare("SELECT id FROM projects WHERE user_id = 'user-2'").get() as { id: string };
  expect(created.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
