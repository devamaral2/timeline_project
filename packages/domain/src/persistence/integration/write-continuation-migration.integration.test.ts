import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0038_continuacao_dos_pedidos_de_escrita` cria `continued_at`: o pedido que ja tinha terminado nao pode abrir um
 * turno novo depois do deploy, e o que ainda esta em aberto tem de continuar quando terminar.
 */
test("a migration da continuacao marca so os pedidos que ja tinham terminado", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0038_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  const statuses = ["pending", "approved", "executing", "done", "rejected", "failed", "unknown", "expired"];
  const insert = db.prepare(`INSERT INTO external_write_requests (id, user_id, run_id, thread_id, tool_call_id, service, tool, operation,
    allowable, args, digest, card, origin, status, created_at, expires_at, finished_at)
    VALUES (?, 'ana', ?, 't1', 'c1', 'github', 'merge_pull_request', 'pull_request.merge', 1, '{}', ?, '{}', 'model', ?, ?, ?, ?)`);
  for (const status of statuses) {
    const open = ["pending", "approved", "executing"].includes(status);
    insert.run(status, `run-${status}`, "0".repeat(64), status, "2026-12-01T00:00:00.000Z", "2026-12-08T00:00:00.000Z", open ? null : "2026-12-02T00:00:00.000Z");
  }

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const rows = db.prepare("SELECT status, continued_at AS continuedAt FROM external_write_requests").all() as { status: string; continuedAt: string | null }[];
  expect(Object.fromEntries(rows.map((row) => [row.status, row.continuedAt]))).toEqual({
    pending: null,
    approved: null,
    executing: null,
    done: "2026-12-02T00:00:00.000Z",
    rejected: "2026-12-02T00:00:00.000Z",
    failed: "2026-12-02T00:00:00.000Z",
    unknown: "2026-12-02T00:00:00.000Z",
    expired: "2026-12-02T00:00:00.000Z",
  });
});
