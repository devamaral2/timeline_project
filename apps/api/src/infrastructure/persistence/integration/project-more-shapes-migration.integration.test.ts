import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { API_MIGRATIONS_DIR } from "../database/api-database";

/** A migration `0013_mais_formas_do_projeto` preserva projetos existentes e aceita as formas novas no CHECK. */
test("a migration de mais formas preserva projetos existentes e valida os novos identificadores", () => {
  const migrations = loadMigrations(API_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0013_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal, description, glyph, color)
    VALUES
      ('d1', 'user-1', 'diario', 1, '', NULL, NULL),
      ('casa', 'user-1', 'Casa', 0, 'Reforma', 'house', 'amber');
  `);

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const preserved = db.prepare("SELECT id, name, personal, description, glyph, color FROM projects ORDER BY id").all();
  expect(preserved.map((row) => ({ ...(row as object) }))).toEqual([
    { id: "casa", name: "Casa", personal: 0, description: "Reforma", glyph: "house", color: "amber" },
    { id: "d1", name: "diario", personal: 1, description: "", glyph: null, color: null },
  ]);

  for (const glyph of ["hexagon", "ellipse", "arrow_up", "checker"]) {
    db.prepare("UPDATE projects SET glyph = ? WHERE id = 'casa'").run(glyph);
    const updated = db.prepare("SELECT glyph FROM projects WHERE id = 'casa'").get() as { glyph: string };
    expect(updated.glyph).toBe(glyph);
  }

  expect(() => db.exec("UPDATE projects SET glyph = 'unknown' WHERE id = 'casa'")).toThrow();
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
