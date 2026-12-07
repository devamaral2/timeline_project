import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { API_MIGRATIONS_DIR } from "../database/api-database";

/** A migration `0010_glifo_e_cor_do_projeto` acrescenta `glyph` e `color` opcionais em `projects`. */
test("a migration de glifo e cor do projeto preserva projetos existentes com NULL e valida os valores permitidos", () => {
  const migrations = loadMigrations(API_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0010_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal) VALUES ('d1', 'user-1', 'diario', 1), ('casa', 'user-1', 'Casa', 0);
  `);

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const initial = db.prepare("SELECT id, glyph, color FROM projects ORDER BY id").all();
  expect(initial.map((row) => ({ ...(row as object) }))).toEqual([
    { id: "casa", glyph: null, color: null },
    { id: "d1", glyph: null, color: null },
  ]);

  db.exec("UPDATE projects SET glyph = 'house', color = 'amber' WHERE id = 'casa'");
  const updated = db.prepare("SELECT glyph, color FROM projects WHERE id = 'casa'").get() as { glyph: string; color: string };
  expect(updated).toEqual({ glyph: "house", color: "amber" });

  expect(() => db.exec("UPDATE projects SET glyph = 'unknown' WHERE id = 'casa'")).toThrow();
  expect(() => db.exec("UPDATE projects SET color = 'red' WHERE id = 'casa'")).toThrow();
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
