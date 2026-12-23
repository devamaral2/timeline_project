import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Migration } from "./migrate";
import { DatabaseSync } from "./node-sqlite";
import { openMigratedDatabase, openUpToDateDatabase } from "./open";
import { sql } from "./sql";

// Liga o caso de dois processos: o que olha o disco antes de o outro publicar a copia dele nao a enxerga.
const race = vi.hoisted(() => ({ unseen: false }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const existsSync = (path: Parameters<typeof fs.existsSync>[0]) =>
    !(race.unseen && String(path).includes(".antes-de-")) && fs.existsSync(path);
  return { ...fs, existsSync };
});

const first: Migration = { name: "0000_first.sql", sql: "CREATE TABLE notes (text TEXT)" };
const broken: Migration = { name: "0001_broken.sql", sql: "INSERT INTO missing VALUES (1)" };
const fixed: Migration = { name: "0001_broken.sql", sql: "CREATE TABLE tags (name TEXT)" };

describe("openMigratedDatabase", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sqlite-open-"));
    path = join(dir, "app.sqlite");
    openMigratedDatabase(path, { migrations: [first] }).close();
  });
  afterEach(() => {
    race.unseen = false;
    rmSync(dir, { recursive: true, force: true });
  });

  const copies = () => readdirSync(dir).filter((file) => file.includes(".antes-de-")).sort();
  const write = (text: string) => {
    const db = new DatabaseSync(path);
    db.prepare("INSERT INTO notes (text) VALUES (?)").run(text);
    db.close();
  };
  const notesIn = (file: string) => {
    const db = new DatabaseSync(join(dir, file), { readOnly: true });
    const rows = db.prepare("SELECT text FROM notes ORDER BY rowid").all() as { text: string }[];
    db.close();
    return rows.map((row) => row.text);
  };
  /** Uma subida do pod com a migration que falha. */
  const restart = () => expect(() => openMigratedDatabase(path, { migrations: [first, broken] })).toThrow(/missing/);

  it("leaves no copy behind when the migrations succeed", () => {
    write("before the release");
    const log: string[] = [];

    openMigratedDatabase(path, { migrations: [first, fixed], log: (message) => log.push(message) }).close();

    expect(log).toContainEqual(expect.stringContaining("app.sqlite.antes-de-0001_broken.sqlite"));
    expect(copies()).toEqual([]);
  });

  it("removes the copies of the failed attempts once a fixed migration succeeds", () => {
    restart();
    restart();
    expect(copies()).toHaveLength(2);

    openMigratedDatabase(path, { migrations: [first, fixed] }).close();

    expect(copies()).toEqual([]);
  });

  it("removes the copy of a migration that applied in an attempt where a later one failed", () => {
    const later: Migration = { name: "0002_later.sql", sql: "INSERT INTO missing VALUES (1)" };
    expect(() => openMigratedDatabase(path, { migrations: [first, fixed, later] })).toThrow(/missing/);
    expect(copies()).toEqual(["app.sqlite.antes-de-0001_broken.sqlite"]);

    openMigratedDatabase(path, { migrations: [first, fixed, { ...later, sql: "SELECT 1" }] }).close();

    expect(copies()).toEqual([]);
  });

  it("removes the half-written copy of a process that died, and leaves the one of a process still writing", () => {
    const dead = "app.sqlite.antes-de-0001_broken.999999999.parcial";
    const alive = `app.sqlite.antes-de-0001_broken.${process.ppid}.parcial`;
    writeFileSync(join(dir, dead), "half");
    writeFileSync(join(dir, alive), "half");

    openMigratedDatabase(path, { migrations: [first, fixed] }).close();

    expect(copies()).toEqual([alive]);
  });

  it("keeps the first copy and only the latest one, however many times a failing migration is retried", () => {
    write("before the release");
    restart();
    expect(copies()).toEqual(["app.sqlite.antes-de-0001_broken.sqlite"]);

    restart();
    write("written between two attempts");
    restart();
    restart();

    expect(copies()).toEqual([
      "app.sqlite.antes-de-0001_broken-ultima.sqlite",
      "app.sqlite.antes-de-0001_broken.sqlite",
    ]);
    expect(notesIn("app.sqlite.antes-de-0001_broken.sqlite")).toEqual(["before the release"]);
    expect(notesIn("app.sqlite.antes-de-0001_broken-ultima.sqlite")).toEqual([
      "before the release",
      "written between two attempts",
    ]);
  });

  it("never replaces the first copy, even from a process that did not see it", () => {
    write("before the release");
    restart();
    write("written after the first copy");

    race.unseen = true;
    restart();

    expect(copies()).toEqual(["app.sqlite.antes-de-0001_broken.sqlite"]);
    expect(notesIn("app.sqlite.antes-de-0001_broken.sqlite")).toEqual(["before the release"]);
  });
});

describe("openUpToDateDatabase", () => {
  const second: Migration = { name: "0001_second.sql", sql: "CREATE TABLE tags (name TEXT)" };
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sqlite-up-to-date-"));
    path = join(dir, "app.sqlite");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const tables = () => {
    const db = new DatabaseSync(path, { readOnly: true });
    // Sem as internas do SQLite: o `PRAGMA optimize` do fechamento cria a `sqlite_stat1`.
    const rows = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite@_%' ESCAPE '@' ORDER BY name")
      .all();
    db.close();
    return rows.map((row) => String(row.name));
  };

  it("opens a database that an earlier step already migrated", async () => {
    openMigratedDatabase(path, { migrations: [first] }).close();

    const database = openUpToDateDatabase(path, { migrations: [first] });
    await database.execute(sql`INSERT INTO notes (text) VALUES ('a')`);

    expect(await database.all(sql`SELECT text FROM notes`)).toEqual([{ text: "a" }]);
    database.close();
  });

  it("refuses pending migrations and applies none of them", () => {
    openMigratedDatabase(path, { migrations: [first] }).close();

    expect(() => openUpToDateDatabase(path, { migrations: [first, second] })).toThrow(
      /pending migrations \(0001_second\.sql\)/,
    );
    expect(tables()).toEqual(["notes", "schema_migrations"]);
  });

  it("refuses a database nobody migrated, without writing a schema into it", () => {
    new DatabaseSync(path).close();

    expect(() => openUpToDateDatabase(path, { migrations: [first] })).toThrow(/pending migrations/);
    expect(tables()).toEqual([]);
  });

  it("refuses a missing file instead of creating it", () => {
    expect(() => openUpToDateDatabase(path, { migrations: [first] })).toThrow(/does not exist/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses a database from a newer build or with an edited migration", () => {
    openMigratedDatabase(path, { migrations: [first, second] }).close();

    expect(() => openUpToDateDatabase(path, { migrations: [first] })).toThrow(/newer build/);
    expect(() => openUpToDateDatabase(path, { migrations: [first, { ...second, sql: "SELECT 1" }] })).toThrow(
      /changed after it was applied/,
    );
  });
});

describe("independent database files", () => {
  it("keeps one registry per file, each with only its own migrations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sqlite-two-files-"));
    const app: Migration = { name: "0000_app.sql", sql: "CREATE TABLE tasks (title TEXT)" };
    const agents: Migration = { name: "0000_agents.sql", sql: "CREATE TABLE agent_runs (id TEXT)" };

    const appDb = openMigratedDatabase(join(dir, "app.db"), { migrations: [app] });
    const agentsDb = openMigratedDatabase(join(dir, "agents.db"), { migrations: [agents] });

    const applied = sql`SELECT name FROM schema_migrations`;
    expect(await appDb.all(applied)).toEqual([{ name: "0000_app.sql" }]);
    expect(await agentsDb.all(applied)).toEqual([{ name: "0000_agents.sql" }]);
    appDb.close();
    agentsDb.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
