import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

const BOOKMARK = "0022_artefato_salvo.sql";

/** A migration `0022` abre `bookmarked_at` em `artifacts` (ADR 0048): Salvos, na lista de Artefatos. */
describe("a migration do artefato salvo", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === BOOKMARK);

  function databaseBefore(): DatabaseSync {
    expect(index).toBeGreaterThan(0);
    const db = new DatabaseSync(":memory:");
    migrateDatabase(db, { migrations: migrations.slice(0, index) });
    db.exec(`
      INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('d1', 'user-1', 'diario', 1, 'wave');
      INSERT INTO artifacts (id, user_id, project_id, type, name, data) VALUES
        ('nota-antiga', 'user-1', 'd1', 'text', 'Nota', '{"body":"a"}');`);
    return db;
  }

  test("o que ja existia segue fora de Salvos, com a revisao e a data de antes", () => {
    const db = databaseBefore();
    const before = db.prepare("SELECT revision, updated_at AS updatedAt FROM artifacts WHERE id = 'nota-antiga'").get();

    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    expect(db.prepare("SELECT bookmarked_at AS at FROM artifacts WHERE id = 'nota-antiga'").get()).toEqual({ at: null });
    expect(db.prepare("SELECT revision, updated_at AS updatedAt FROM artifacts WHERE id = 'nota-antiga'").get()).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("o artefato global nao se salva: o CHECK recusa bookmarked_at sem dono", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    db.prepare("UPDATE artifacts SET bookmarked_at = '2026-12-15T10:00:00.000Z' WHERE id = 'nota-antiga'").run();
    expect(db.prepare("SELECT bookmarked_at AS at FROM artifacts WHERE id = 'nota-antiga'").get()).toEqual({ at: "2026-12-15T10:00:00.000Z" });

    expect(() =>
      db
        .prepare("INSERT INTO artifacts (id, user_id, type, name, data, bookmarked_at) VALUES ('global', NULL, 'food', 'Arroz', '{}', '2026-12-15T10:00:00.000Z')")
        .run(),
    ).toThrow(/CHECK/);
  });
});
