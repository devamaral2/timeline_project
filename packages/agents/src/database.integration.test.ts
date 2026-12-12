import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMigratedDatabase, sql } from "@repo/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { agentsMigrations, openAgentsDatabase, openUpToDateAgentsDatabase } from "./database";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase | undefined;
afterEach(() => temp?.cleanup());

const columnsOf = (db: TempAgentsDatabase, table: string) =>
  (db.database.handle.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);

describe("agents.db", () => {
  it("nasce com as tabelas dos agentes, e agents e agent_runs pertencem a um usuario", () => {
    temp = openTempAgentsDatabase();

    const tables = (
      temp.database.handle
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'agent%' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toEqual([
      "agent_conversations",
      "agent_jobs",
      "agent_run_events",
      "agent_run_log_chunks",
      "agent_run_logs",
      "agent_runs",
      "agent_schedules",
      "agents",
    ]);
    expect(columnsOf(temp, "agents")).toContain("user_id");
    expect(columnsOf(temp, "agent_runs")).toEqual(
      expect.arrayContaining(["user_id", "kind", "project_id", "payload", "phase", "conversation_id", "external_key", "meta"]),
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

describe("a migration 0001 sobre um agents.db que ja tem a 0000", () => {
  it("aplica sem perder as execucoes, o log e o job que ja existiam", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    try {
      const path = join(dir, "agents.sqlite");
      const [initial, ...rest] = agentsMigrations();
      expect(initial?.name).toBe("0000_inicial.sql");
      expect(rest.map((migration) => migration.name)).toEqual(["0001_conversas_logs_agendamentos.sql"]);

      const old = openMigratedDatabase(path, { migrations: [initial as NonNullable<typeof initial>] });
      await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES ('a1', 'u1', 'agenda')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, agent_id, kind, payload) VALUES ('r1', 'u1', 'a1', 'agent', '{"prompt":"oi"}')`);
      await old.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'run.queued', '{}')`);
      await old.execute(sql`INSERT INTO agent_jobs (id, run_id, user_id, kind) VALUES ('j1', 'r1', 'u1', 'agent')`);
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const run = await upgraded.get<Record<string, unknown>>(sql`SELECT * FROM agent_runs WHERE id = 'r1'`);
        expect(run).toMatchObject({ payload: '{"prompt":"oi"}', phase: null, conversation_id: null, external_key: null, meta: "{}" });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_run_events`)).toEqual({ n: 1 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_jobs`)).toEqual({ n: 1 });
        const applied = (await upgraded.all<{ name: string }>(sql`SELECT name FROM schema_migrations ORDER BY name`)).map((row) => row.name);
        expect(applied).toEqual(["0000_inicial.sql", "0001_conversas_logs_agendamentos.sql"]);
        // O banco de volta aberto como "em dia": nao ha migration pendente.
        upgraded.close();
        openUpToDateAgentsDatabase(path).close();
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a identidade externa de uma execucao e unica por usuario e tipo, e execucoes sem chave nao colidem", async () => {
    temp = openTempAgentsDatabase();
    const { database } = temp;
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind, external_key) VALUES ('r1', 'u1', 'deploy', 'k')`);

    await expect(
      database.execute(sql`INSERT INTO agent_runs (id, user_id, kind, external_key) VALUES ('r2', 'u1', 'deploy', 'k')`),
    ).rejects.toThrow(/UNIQUE/);
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind, external_key) VALUES ('r3', 'u2', 'deploy', 'k')`);
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind, external_key) VALUES ('r4', 'u1', 'voice', 'k')`);
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('r5', 'u1', 'deploy')`);
    await database.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('r6', 'u1', 'deploy')`);
  });
});
