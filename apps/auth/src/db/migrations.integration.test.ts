import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { afterEach, expect, it } from "vitest";
import { AUTH_MIGRATIONS_DIR } from "./client";
import { AUTH_SCHEMA_VERSION } from "./readiness";
import { createAuthTestDatabase, type AuthTestDatabase } from "../testing/sqlite-test-database";

let fixture: AuthTestDatabase | undefined;
afterEach(async () => { await fixture?.close(); fixture = undefined; });

it("applies every migration, is safe to repeat, and leaves the version the code expects", async () => {
  const migrations = loadMigrations(AUTH_MIGRATIONS_DIR);
  const db = new DatabaseSync(":memory:");
  expect(migrateDatabase(db, { migrations })).toEqual(migrations.map((migration) => migration.name));
  // Repetir a migracao e parte do runbook: a segunda execucao e um no-op.
  expect(migrateDatabase(db, { migrations })).toEqual([]);
  expect(db.prepare("SELECT version FROM auth_schema_meta").all()).toEqual([{ version: AUTH_SCHEMA_VERSION }]);
  const tables = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
  expect(tables).toEqual(expect.arrayContaining([
    "audit_log", "auth_schema_meta", "device_keys", "invites", "machine_pairings",
    "rate_limit_buckets", "refresh_tokens", "role_permissions", "roles",
    "sessions", "share_links", "signing_keys", "user_box_requests", "user_computers", "user_permissions", "user_roles", "users",
  ]));
  expect(tables).not.toEqual(expect.arrayContaining(["authentication_attempts", "mfa_challenges", "recovery_codes"]));
});

// O nome antigo do recurso: este arquivo esta na lista de excecoes da varredura de residuos (test/residuos/varredura.ts).
const OLD = "event";

it("seeds the system roles with task permissions and refuses the old names and unknown ones", async () => {
  fixture = await createAuthTestDatabase();
  const db = fixture.open();
  const roles = await db.query<{ role_key: string; permission: string }>(
    "SELECT role_key, permission FROM role_permissions ORDER BY role_key, permission",
  );
  expect(roles.rows.map((row) => `${row.role_key}/${row.permission}`)).toEqual([
    "admin/*:manage",
    "member/tag:create", "member/tag:read", "member/task:create", "member/task:delete", "member/task:read", "member/task:update",
    "viewer/tag:read", "viewer/task:read",
  ]);
  await db.query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('user-1', 'u1@example.com', 'U1', 'pending_invite', $1, $1)", [new Date()]);
  await expect(db.query(`INSERT INTO role_permissions (role_key, permission) VALUES ('member', '${OLD}:read')`)).rejects.toThrow(/CHECK/);
  await expect(db.query(`INSERT INTO user_permissions (user_id, permission, effect) VALUES ('user-1', '${OLD}:read', 'allow')`)).rejects.toThrow(/CHECK/);
  await expect(db.query("INSERT INTO user_permissions (user_id, permission, effect) VALUES ('user-1', 'task:fly', 'allow')")).rejects.toThrow(/CHECK/);
  await db.query("INSERT INTO user_permissions (user_id, permission, effect) VALUES ('user-1', 'grant:manage', 'deny')");
});

it("rejects an unknown authentication method and a refresh token that is not valid for exactly 30 days", async () => {
  fixture = await createAuthTestDatabase();
  const db = fixture.open();
  const at = new Date("2026-09-01T00:00:00.000Z");
  await db.query("INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'h', 'active', $1, $1)", [at]);
  const session = "INSERT INTO sessions (id, user_id, amr, auth_time, last_used_at, created_at) VALUES ($1, 'u', $2, $3, $3, $3)";
  await expect(db.query(session, ["s0", ["pwd", "sms"], at])).rejects.toThrow(/unknown authentication method/);
  await expect(db.query(session, ["s0", [], at])).rejects.toThrow(/CHECK/);
  await db.query(session, ["s1", ["pwd"], at]);
  const token = "INSERT INTO refresh_tokens (id, token_hash, session_id, expires_at, created_at) VALUES ($1, $2, 's1', $3, $4)";
  await expect(db.query(token, ["r0", "h0", new Date(at.getTime() + 29 * 86_400_000), at])).rejects.toThrow(/CHECK/);
  await db.query(token, ["r1", "h1", new Date(at.getTime() + 30 * 86_400_000), at]);
  const row = (await db.query("SELECT amr, auth_time FROM sessions WHERE id = 's1'")).rows[0];
  expect(row).toEqual({ amr: ["pwd"], auth_time: at });
});

it("accepts a device key for the transcription service or the deploy report, and nothing else", async () => {
  fixture = await createAuthTestDatabase();
  const db = fixture.open();
  const at = new Date("2026-12-04T00:00:00.000Z");
  await db.query("INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'h', 'active', $1, $1)", [at]);
  const insert = "INSERT INTO device_keys (id, user_id, label, permission, key_hash, created_at) VALUES ($1, 'u', 'pc', $2, $3, $4)";
  await db.query(insert, ["k1", "transcription:work", "h1", at]);
  await db.query(insert, ["k2", "deploy:report", "h2", at]);
  await expect(db.query(insert, ["k3", "task:manage", "h3", at])).rejects.toThrow(/CHECK/);
  await expect(db.query(insert, ["k4", "deploy:report", "h2", at])).rejects.toThrow(/UNIQUE/);
});

it("a chave do programa dos modelos é sempre presa a um computador, e nenhuma outra é", async () => {
  fixture = await createAuthTestDatabase();
  const db = fixture.open();
  const at = new Date("2026-12-27T00:00:00.000Z");
  const machine = "3f0c2b7a-1d2e-4f5a-8b9c-0d1e2f3a4b5c";
  await db.query("INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'h', 'active', $1, $1)", [at]);
  const insert = "INSERT INTO device_keys (id, user_id, label, permission, machine_id, key_hash, created_at) VALUES ($1, 'u', 'pc', $2, $3, $4, $5)";
  await db.query(insert, ["k1", "local-models:run", machine, "h1", at]);
  await expect(db.query(insert, ["k2", "local-models:run", null, "h2", at])).rejects.toThrow(/CHECK/);
  await expect(db.query(insert, ["k3", "local-models:run", "pc", "h3", at])).rejects.toThrow(/CHECK/);
  await expect(db.query(insert, ["k4", "transcription:work", machine, "h4", at])).rejects.toThrow(/CHECK/);
  await expect(
    db.query("INSERT INTO device_keys (id, user_id, label, kind, machine_id, key_hash, last_four, created_at) VALUES ('k5', 'u', 'pc', 'access', $1, 'h5', '1234', $2)", [machine, at]),
  ).rejects.toThrow(/CHECK/);
});

it("a migracao do programa dos modelos guarda as chaves e os contadores que ja existiam", () => {
  const migrations = loadMigrations(AUTH_MIGRATIONS_DIR);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.filter((migration) => migration.name < "0010") });
  const at = "2026-12-27T00:00:00.000Z";
  db.prepare("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'pending_invite', ?, ?)").run(at, at);
  db.prepare("INSERT INTO device_keys (id, user_id, label, permission, key_hash, created_at, revoked_at) VALUES ('d', 'u', 'pc', 'transcription:work', 'h1', ?, ?)").run(at, at);
  db.prepare("INSERT INTO device_keys (id, user_id, label, kind, key_hash, last_four, expires_at, created_at) VALUES ('a', 'u', 'claude', 'access', 'h2', 'wxyz', ?, ?)").run(at, at);
  db.prepare("INSERT INTO rate_limit_buckets (scope, subject_hash, window_started_at, window_expires_at, hit_count, updated_at) VALUES ('invite', 's', ?, ?, 3, ?)").run(at, at, at);
  const keys = db.prepare("SELECT id, user_id, label, kind, permission, key_hash, last_four, expires_at, created_at, last_used_at, revoked_at FROM device_keys ORDER BY id");
  const before = keys.all();

  migrateDatabase(db, { migrations });

  expect(db.prepare("SELECT id, user_id, label, kind, permission, key_hash, last_four, expires_at, created_at, last_used_at, revoked_at FROM device_keys ORDER BY id").all()).toEqual(before);
  expect(db.prepare("SELECT machine_id FROM device_keys").all()).toEqual([{ machine_id: null }, { machine_id: null }]);
  expect(db.prepare("SELECT scope, hit_count FROM rate_limit_buckets").all()).toEqual([{ scope: "invite", hit_count: 3 }]);
});

it("todo usuario que nasce ganha um pedido de box, na mesma transacao, uma vez so; apagar o usuario apaga o pedido (ADR 0057)", async () => {
  fixture = await createAuthTestDatabase();
  const db = fixture.open();
  const at = new Date("2026-12-20T00:00:00.000Z");
  await db.query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('a', 'a@example.com', 'A', 'pending_invite', $1, $1)", [at]);
  await db.query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('b', 'b@example.com', 'B', 'pending_invite', $1, $1)", [at]);
  // Uma transacao que desfaz o INSERT do usuario desfaz o pedido junto.
  await expect(
    db.transaction(async (tx) => {
      await tx.query("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('c', 'c@example.com', 'C', 'pending_invite', $1, $1)", [at]);
      throw new Error("desfaz");
    }),
  ).rejects.toThrow("desfaz");

  const requests = await db.query<{ user_id: string; delivered_at: Date | null; attempts: number }>("SELECT user_id, delivered_at, attempts FROM user_box_requests ORDER BY user_id");
  expect(requests.rows).toEqual([
    { user_id: "a", delivered_at: null, attempts: 0 },
    { user_id: "b", delivered_at: null, attempts: 0 },
  ]);

  await db.query("DELETE FROM users WHERE id = 'b'");
  expect((await db.query("SELECT user_id FROM user_box_requests")).rows).toEqual([{ user_id: "a" }]);
});

it("a migracao do box pede o box dos usuarios que ja existiam", () => {
  const migrations = loadMigrations(AUTH_MIGRATIONS_DIR);
  const db = new DatabaseSync(":memory:");
  const before = migrations.filter((migration) => migration.name < "0003");
  migrateDatabase(db, { migrations: before });
  db.prepare("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('velho', 'v@example.com', 'V', 'pending_invite', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run();

  migrateDatabase(db, { migrations });

  expect(db.prepare("SELECT user_id FROM user_box_requests").all()).toEqual([{ user_id: "velho" }]);
});

it("a migracao do estado do computador o cria dormindo para quem ja existia, e apagar o usuario guarda o pedido de exclusao (ADR 0064)", () => {
  const migrations = loadMigrations(AUTH_MIGRATIONS_DIR);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.filter((migration) => migration.name < "0004") });
  db.prepare("INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('velho', 'v@example.com', 'V', 'pending_invite', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run();

  migrateDatabase(db, { migrations });
  const computers = () => db.prepare("SELECT user_id, state, deletion_requested_at IS NOT NULL AS removing FROM user_computers").all();
  expect(computers()).toEqual([{ user_id: "velho", state: "paused", removing: 0 }]);

  db.exec("PRAGMA foreign_keys = ON");
  db.prepare("DELETE FROM users WHERE id = 'velho'").run();
  expect(computers()).toEqual([{ user_id: "velho", state: "paused", removing: 1 }]);
});
