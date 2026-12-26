import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, it } from "vitest";
import { AUTH_MIGRATIONS_DIR } from "./client";

const AT = "2026-12-01T10:00:00.000Z";

it("a migracao da chave de acesso preserva as chaves de dispositivo e os contadores que ja existiam (ADR 0060)", () => {
  const migrations = loadMigrations(AUTH_MIGRATIONS_DIR);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.filter((migration) => migration.name < "0005") });
  db.exec(`INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'h', 'active', '${AT}', '${AT}')`);
  db.exec(`INSERT INTO device_keys (id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at) VALUES
    ('k1', 'u', 'pc', 'transcription:work', 'h1', '${AT}', '${AT}', NULL),
    ('k2', 'u', 'pipeline', 'deploy:report', 'h2', '${AT}', NULL, '${AT}')`);
  db.exec(`INSERT INTO rate_limit_buckets (scope, subject_hash, window_started_at, window_expires_at, hit_count, blocked_until, updated_at)
    VALUES ('password_email', 's', '${AT}', '${AT}', 3, NULL, '${AT}')`);
  const keys = "SELECT id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at FROM device_keys ORDER BY id";
  const buckets = "SELECT * FROM rate_limit_buckets";
  const before = { keys: db.prepare(keys).all(), buckets: db.prepare(buckets).all() };

  migrateDatabase(db, { migrations });

  expect(db.prepare(keys).all()).toEqual(before.keys);
  expect(db.prepare(buckets).all()).toEqual(before.buckets);
  expect(db.prepare("SELECT DISTINCT kind, last_four, expires_at FROM device_keys").all()).toEqual([{ kind: "device", last_four: null, expires_at: null }]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'device_keys_user_idx'").all()).toHaveLength(1);

  const insert = db.prepare(
    "INSERT INTO device_keys (id, user_id, label, kind, permission, key_hash, last_four, expires_at, created_at) VALUES (?, 'u', 'n', ?, ?, ?, ?, ?, ?)",
  );
  insert.run("a1", "access", null, "a1", "wxyz", null, AT);
  insert.run("a2", "access", null, "a2", "wxyz", AT, AT);
  // Uma chave de acesso nunca ganha permissao de dispositivo, e a de dispositivo nunca fica sem a sua.
  expect(() => insert.run("x1", "access", "deploy:report", "x1", "wxyz", null, AT)).toThrow(/CHECK/);
  expect(() => insert.run("x2", "access", null, "x2", null, null, AT)).toThrow(/CHECK/);
  expect(() => insert.run("x3", "device", null, "x3", null, null, AT)).toThrow(/CHECK/);
  expect(() => insert.run("x4", "device", "task:manage", "x4", null, null, AT)).toThrow(/CHECK/);
  expect(() => insert.run("x5", "outra", null, "x5", "wxyz", null, AT)).toThrow(/CHECK/);
});
