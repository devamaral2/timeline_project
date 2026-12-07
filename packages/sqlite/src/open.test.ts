import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Migration } from "./migrate";
import { DatabaseSync } from "./node-sqlite";
import { openMigratedDatabase } from "./open";

const first: Migration = { name: "0000_first.sql", sql: "CREATE TABLE notes (text TEXT)" };
const broken: Migration = { name: "0001_broken.sql", sql: "INSERT INTO missing VALUES (1)" };

describe("openMigratedDatabase", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sqlite-open-"));
    path = join(dir, "app.sqlite");
    openMigratedDatabase(path, { migrations: [first] }).close();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
});
