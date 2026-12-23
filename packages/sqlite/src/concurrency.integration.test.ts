import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Migration } from "./migrate";
import { DatabaseSync } from "./node-sqlite";
import { openMigratedDatabase } from "./open";
import type { Command, Reply } from "./testing/concurrent-child";

const log: Migration = {
  name: "0000_log.sql",
  sql: "CREATE TABLE log (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, writer INTEGER NOT NULL)",
};
// Lenta de proposito: enquanto um processo a aplica, o outro ja viu a lista de pendentes e espera o lock.
const slow: Migration = {
  name: "0001_slow.sql",
  sql: `CREATE TABLE seed AS
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000) SELECT i FROM n`,
};

async function nextReply(child: ChildProcess): Promise<Reply> {
  const [message] = (await once(child, "message")) as [Reply];
  return message;
}

async function spawnChild(): Promise<ChildProcess> {
  const child = fork(join(__dirname, "testing/concurrent-child.ts"), [], {
    cwd: resolve(__dirname, "../../.."),
    execArgv: ["--import", "tsx"],
  });
  await nextReply(child);
  return child;
}

function send(child: ChildProcess, command: Command): Promise<Reply> {
  const reply = nextReply(child);
  child.send(command);
  return reply;
}

const done = { type: "done", ms: expect.any(Number) };

describe("two processes on the same SQLite file", () => {
  let first: ChildProcess;
  let second: ChildProcess;
  let dir: string;
  let path: string;

  beforeAll(async () => {
    [first, second] = await Promise.all([spawnChild(), spawnChild()]);
  });
  afterAll(() => {
    first.kill();
    second.kill();
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sqlite-processes-"));
    path = join(dir, "app.db");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const rows = <T>(query: string): T[] => {
    const db = new DatabaseSync(path, { readOnly: true });
    const found = db.prepare(query).all() as T[];
    db.close();
    return found;
  };
  const applied = () => rows<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name").map((r) => r.name);

  it("makes a write wait for the other process's transaction instead of failing with SQLITE_BUSY", async () => {
    openMigratedDatabase(path, { migrations: [log] }).close();
    const holder = send(first, { name: "hold", path, ms: 500 });
    expect(await holder).toEqual({ type: "holding" });
    const held = nextReply(first);

    const writer = await send(second, { name: "write", path });

    expect(writer).toEqual(done);
    expect(writer.type === "done" && writer.ms).toBeGreaterThan(300);
    expect(await held).toEqual(done);
    expect(rows("SELECT seq FROM log ORDER BY seq")).toEqual([{ seq: 1 }, { seq: 2 }]);
  });

  it("finishes every write of two processes writing at once", async () => {
    openMigratedDatabase(path, { migrations: [log] }).close();

    const replies = await Promise.all([
      send(first, { name: "burst", path, writes: 60 }),
      send(second, { name: "burst", path, writes: 60 }),
    ]);

    expect(replies).toEqual([done, done]);
    const writers = rows<{ writer: number }>("SELECT writer FROM log ORDER BY seq").map((row) => row.writer);
    expect(writers).toHaveLength(120);
    // Se um tivesse rodado depois do outro, o escritor mudaria uma vez so, e nao haveria disputa para provar nada.
    expect(writers.filter((writer, index) => index > 0 && writer !== writers[index - 1]).length).toBeGreaterThan(1);
  });

  it("lets both processes open a new file together, applying each migration once", async () => {
    for (let round = 0; round < 15; round += 1) {
      path = join(dir, `new-${round}.db`);
      const migrate: Command = { name: "migrate", path, migrations: [log, slow] };

      expect(await Promise.all([send(first, migrate), send(second, migrate)])).toEqual([done, done]);

      expect(applied()).toEqual(["0000_log.sql", "0001_slow.sql"]);
    }
  });

  it("lets both processes open a database with pending migrations together", async () => {
    openMigratedDatabase(path, { migrations: [log] }).close();
    const migrate: Command = { name: "migrate", path, migrations: [log, slow] };

    expect(await Promise.all([send(first, migrate), send(second, migrate)])).toEqual([done, done]);

    expect(applied()).toEqual(["0000_log.sql", "0001_slow.sql"]);
    // Nem a copia de quem chegou depois, e nao aplicou nada, fica para tras; e o que resta e so do dono.
    expect(readdirSync(dir).filter((file) => file.includes(".antes-de-"))).toEqual([]);
    for (const file of readdirSync(dir)) expect((statSync(join(dir, file)).mode & 0o777).toString(8), file).toBe("600");
  });

  it("keeps waiting for a migration that takes longer than busy_timeout", async () => {
    openMigratedDatabase(path, { migrations: [log] }).close();
    expect(await send(first, { name: "hold", path, ms: 6000 })).toEqual({ type: "holding" });
    const held = nextReply(first);

    const late = await send(second, { name: "migrate", path, migrations: [log, slow] });

    expect(late).toEqual(done);
    expect(late.type === "done" && late.ms).toBeGreaterThan(5000);
    expect(await held).toEqual(done);
    expect(applied()).toEqual(["0000_log.sql", "0001_slow.sql"]);
  });
});
