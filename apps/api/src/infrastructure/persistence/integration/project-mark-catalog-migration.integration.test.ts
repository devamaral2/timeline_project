import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { API_MIGRATIONS_DIR } from "../database/api-database";

/**
 * A migration `0015_catalogo_da_marca_do_projeto` guarda tambem o sorteio automatico (ADR 0034), que a rota do catalogo
 * nao mostra: os 15 glifos e o lugar de cada um. A ordem decide o glifo de um projeto pelo hash do nome, entao ela fica
 * fixa aqui.
 */
test("o sorteio automatico sao os 15 glifos de sempre, nos lugares 0 a 14", () => {
  const migrations = loadMigrations(API_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0015_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const pool = db.prepare("SELECT id, auto_position FROM project_glyphs WHERE auto_position IS NOT NULL ORDER BY auto_position").all();

  expect(pool.map((row) => (row as { id: string }).id)).toEqual([
    "knot", "tile", "diamond", "benzene", "grid", "branch", "power", "hourglass", "house", "sun", "currency", "target",
    "cluster", "spark", "flag",
  ]);
  expect(pool.map((row) => (row as { auto_position: number }).auto_position)).toEqual([...Array(15).keys()]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
