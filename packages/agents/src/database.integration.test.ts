import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "@repo/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { openAgentsDatabase, openUpToDateAgentsDatabase } from "./database";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase | undefined;
afterEach(() => temp?.cleanup());

const columnsOf = (db: TempAgentsDatabase, table: string) =>
  (db.database.handle.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);

describe("agents.db", () => {
  it("nasce com as quatro tabelas, e agents e agent_runs pertencem a um usuario", () => {
    temp = openTempAgentsDatabase();

    const tables = (
      temp.database.handle
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'agent%' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toEqual(["agent_jobs", "agent_run_events", "agent_runs", "agents"]);
    expect(columnsOf(temp, "agents")).toContain("user_id");
    expect(columnsOf(temp, "agent_runs")).toEqual(
      expect.arrayContaining(["user_id", "kind", "project_id", "payload"]),
    );
    expect(columnsOf(temp, "agent_run_events")).toEqual(["run_id", "seq", "type", "payload", "created_at"]);
  });

  it("o log de uma execucao so cresce: a linha gravada nao muda", async () => {
    temp = openTempAgentsDatabase();
    const { database } = temp;
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('r1', 'u1', 'agent')`);
    await database.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'a', '{}')`);

    await expect(database.execute(sql`UPDATE agent_run_events SET payload = '{"x":1}' WHERE run_id = 'r1'`)).rejects.toThrow(
      /append-only/,
    );
  });

  it("recusa abrir sem migrar um arquivo que nao existe, e abre o que ja foi migrado", () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    try {
      const path = join(dir, "agents.sqlite");
      expect(() => openUpToDateAgentsDatabase(path)).toThrow(/does not exist/);

      openAgentsDatabase(path).close();
      openUpToDateAgentsDatabase(path).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
