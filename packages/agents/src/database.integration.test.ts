import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Migration, openMigratedDatabase, type SqliteDatabase, sql } from "@repo/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { agentsMigrations, openAgentsDatabase, openUpToDateAgentsDatabase } from "./database";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase | undefined;
afterEach(() => temp?.cleanup());

/** Uma execucao crua com a thread de mesmo id: depois da 0002 a execucao sem thread e recusada. */
async function insertRawRun(database: TempAgentsDatabase["database"], id: string, userId: string, kind: string, externalKey?: string) {
  await database.execute(sql`INSERT INTO agent_threads (id, user_id) VALUES (${id}, ${userId})`);
  await database.execute(sql`INSERT INTO agent_runs (id, thread_id, user_id, kind, external_key) VALUES (${id}, ${id}, ${userId}, ${kind}, ${externalKey ?? null})`);
}

const columnsOf = (db: TempAgentsDatabase, table: string) =>
  (db.database.handle.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);

describe("agents.db", () => {
  it("a 0018 marca como do Claude as conversas locais e os turnos que ja existiam, sem tocar no resto", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-local-program-"));
    const path = join(dir, "agents.sqlite");
    try {
      const before = agentsMigrations().filter((migration) => migration.name < "0018");
      const old = openMigratedDatabase(path, { migrations: before as Migration[] });
      await old.execute(sql`INSERT INTO agent_conversations (id, user_id, kind, external_key, meta) VALUES ('c1', 'u1', 'local', 'sessao:1', '{"title":"Oi"}')`);
      await old.execute(sql`INSERT INTO agent_conversations (id, user_id, kind) VALUES ('c2', 'u1', 'chat')`);
      await insertRawRun(old, "t1", "u1", "local-chat-turn", "turno-1");
      await insertRawRun(old, "t2", "u1", "chat-turn", "turno-2");
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const conversations = await upgraded.all<{ id: string; external_key: string | null; meta: string }>(
          sql`SELECT id, external_key, meta FROM agent_conversations ORDER BY id`,
        );
        expect(conversations.map((row) => [row.id, row.external_key, JSON.parse(row.meta)])).toEqual([
          ["c1", "claude:sessao:1", { title: "Oi", program: "claude", localSessionId: "sessao:1" }],
          ["c2", null, {}],
        ]);
        const runs = await upgraded.all<{ id: string; external_key: string; meta: string }>(sql`SELECT id, external_key, meta FROM agent_runs ORDER BY id`);
        expect(runs.map((row) => [row.id, row.external_key, JSON.parse(row.meta)])).toEqual([
          ["t1", "claude:turno-1", { program: "claude" }],
          ["t2", "turno-2", {}],
        ]);
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
      "agent_threads",
      "agent_usage",
      "agents",
    ]);
    expect(columnsOf(temp, "agents")).toContain("user_id");
    expect(columnsOf(temp, "agent_runs")).toEqual(
      expect.arrayContaining(["user_id", "kind", "project_id", "payload", "phase", "conversation_id", "external_key", "meta"]),
    );
    expect(columnsOf(temp, "agent_run_events")).toEqual(["run_id", "seq", "type", "payload", "created_at", "origin"]);
  });

  it("o log de uma execucao so cresce: a linha gravada nao muda", async () => {
    temp = openTempAgentsDatabase();
    const { database } = temp;
    await insertRawRun(database, "r1", "u1", "agent");
    await database.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'a', '{}')`);

    await expect(database.execute(sql`UPDATE agent_run_events SET payload = '{"x":1}' WHERE run_id = 'r1'`)).rejects.toThrow(
      /append-only/,
    );
  });

  it("a excecao da retencao: so a carga de mensagem ou de compactacao de uma execucao encerrada e ainda nao marcada", async () => {
    temp = openTempAgentsDatabase();
    const { database } = temp;
    await insertRawRun(database, "r1", "u1", "agent");
    await database.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'message', '{}'), ('r1', 2, 'compaction', '{}'), ('r1', 3, 'usage', '{}')`);
    const rewrite = (seq: number) => database.execute(sql`UPDATE agent_run_events SET payload = '{"x":1}' WHERE run_id = 'r1' AND seq = ${seq}`);
    await expect(rewrite(1)).rejects.toThrow(/append-only/);

    await database.execute(sql`UPDATE agent_runs SET status = 'succeeded', finished_at = '2026-12-01T00:00:00.000Z' WHERE id = 'r1'`);
    await rewrite(1);
    await rewrite(2);
    await expect(rewrite(3)).rejects.toThrow(/append-only/);
    await expect(database.execute(sql`UPDATE agent_run_events SET type = 'text' WHERE run_id = 'r1' AND seq = 1`)).rejects.toThrow(/append-only/);

    await database.execute(sql`UPDATE agent_runs SET outside_content_removed_at = '2027-01-01T00:00:00.000Z' WHERE id = 'r1'`);
    await expect(rewrite(1)).rejects.toThrow(/append-only/);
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
      expect(rest.map((migration) => migration.name)).toEqual([
        "0001_conversas_logs_agendamentos.sql",
        "0002_threads.sql",
        "0003_aguardando_resposta.sql",
        "0004_threads_de_uma_vez.sql",
        "0005_executar_agora_sobre_de_uma_vez.sql",
        "0006_guias_conexoes_composio.sql",
        "0007_interrupcoes_de_jobs.sql",
        "0008_catalogo_de_provedores.sql",
        "0009_registro_de_uso.sql",
        "0010_devolucao_da_vaga.sql",
        "0011_pedidos_ao_composio.sql",
        "0012_registro_coberto.sql",
        "0013_transcricao_cobre_mensagem.sql",
        "0014_oferta_gratis.sql",
        "0015_retencao_conteudo_de_fora.sql",
        "0016_teto_e_vez_por_pessoa.sql",
        "0017_origem_do_conteudo.sql",
        "0018_programa_da_conversa_local.sql",
        "0019_geracoes_no_computador.sql",
      ]);

      const old = openMigratedDatabase(path, { migrations: [initial as NonNullable<typeof initial>] });
      await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES ('a1', 'u1', 'agenda')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, agent_id, kind, payload) VALUES ('r1', 'u1', 'a1', 'agent', '{"prompt":"oi"}')`);
      await old.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'run.queued', '{}')`);
      await old.execute(sql`INSERT INTO agent_jobs (id, run_id, user_id, kind) VALUES ('j1', 'r1', 'u1', 'agent')`);
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const run = await upgraded.get<Record<string, unknown>>(sql`SELECT * FROM agent_runs WHERE id = 'r1'`);
        expect(run).toMatchObject({ payload: '{"prompt":"oi"}', phase: null, conversation_id: null, external_key: null, meta: "{}", thread_id: "r1" });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_run_events`)).toEqual({ n: 1 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_jobs`)).toEqual({ n: 1 });
        const applied = (await upgraded.all<{ name: string }>(sql`SELECT name FROM schema_migrations ORDER BY name`)).map((row) => row.name);
        expect(applied).toEqual([
          "0000_inicial.sql",
          "0001_conversas_logs_agendamentos.sql",
          "0002_threads.sql",
          "0003_aguardando_resposta.sql",
          "0004_threads_de_uma_vez.sql",
          "0005_executar_agora_sobre_de_uma_vez.sql",
          "0006_guias_conexoes_composio.sql",
          "0007_interrupcoes_de_jobs.sql",
          "0008_catalogo_de_provedores.sql",
          "0009_registro_de_uso.sql",
          "0010_devolucao_da_vaga.sql",
          "0011_pedidos_ao_composio.sql",
          "0012_registro_coberto.sql",
          "0013_transcricao_cobre_mensagem.sql",
          "0014_oferta_gratis.sql",
          "0015_retencao_conteudo_de_fora.sql",
          "0016_teto_e_vez_por_pessoa.sql",
          "0017_origem_do_conteudo.sql",
          "0018_programa_da_conversa_local.sql",
          "0019_geracoes_no_computador.sql",
        ]);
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
    await insertRawRun(database, "r1", "u1", "deploy", "k");

    await expect(
      insertRawRun(database, "r2", "u1", "deploy", "k"),
    ).rejects.toThrow(/UNIQUE/);
    await insertRawRun(database, "r3", "u2", "deploy", "k");
    await insertRawRun(database, "r4", "u1", "voice", "k");
    await insertRawRun(database, "r5", "u1", "deploy");
    await insertRawRun(database, "r6", "u1", "deploy");
  });
});

describe("a migration 0002 (threads) sobre um agents.db que ja tem a 0001", () => {
  async function upgradeFrom0001(seed: (old: SqliteDatabase) => Promise<void>) {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    const path = join(dir, "agents.sqlite");
    const [initial, second] = agentsMigrations();
    const old = openMigratedDatabase(path, { migrations: [initial, second] as Migration[] });
    await seed(old);
    old.close();
    return { upgraded: openAgentsDatabase(path), dir };
  }

  it("leva a conversa, a rotina e a execucao avulsa para a thread certa, com a escolha de revisao como situacao", async () => {
    const { upgraded, dir } = await upgradeFrom0001(async (old) => {
      await old.execute(sql`INSERT INTO agent_conversations (id, user_id, kind, title, project_id, meta) VALUES
        ('c-plain', 'u1', 'chat', 'Comum', 'p1', '{"skipReview":true}'),
        ('c-later', 'u1', 'chat', 'Depois', NULL, '{"bookmarked":true,"skipReview":false}'),
        ('c-review', 'u1', 'chat', 'Revisar', 'p1', '{"skipReview":false}'),
        ('c-done', 'u1', 'local', 'Feita', NULL, '{"situation":"reviewed"}'),
        ('c-explicit', 'u1', 'chat', NULL, NULL, '{"situation":"to_review","skipReview":true}')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, kind, conversation_id) VALUES ('turn-1', 'u1', 'chat-turn', 'c-plain'), ('turn-2', 'u1', 'chat-turn', 'c-plain')`);
      await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES ('ag1', 'u1', 'Resumo da manha'), ('ag2', 'u1', 'Outro agente')`);
      await old.execute(sql`INSERT INTO agent_schedules (agent_id, user_id, project_id, schedule) VALUES ('ag1', 'u1', 'p2', '{}')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, kind, agent_id, project_id) VALUES ('fire-1', 'u1', 'scheduled-task', 'ag1', 'p2'), ('fire-2', 'u1', 'scheduled-task', 'ag1', 'p2')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, kind, payload, project_id, meta) VALUES
        ('voice-1', 'u1', 'voice', '{"transcript":"  criar tarefa dentista  "}', 'p1', '{"situation":"bookmarked"}'),
        ('edit-1', 'u2', 'entity-edit', '{"text":"mudar titulo"}', NULL, '{"situation":"reviewed"}'),
        ('deploy-1', 'u1', 'deploy', '{}', NULL, '{"title":"Deploy 12"}'),
        ('general-1', 'u1', 'general-agent', '{"prompt":"pinte a sala"}', NULL, '{"situation":"to_review"}')`);
    });
    try {
      const threads = await upgraded.all<Record<string, unknown>>(
        sql`SELECT id, user_id, kind, title, project_id, situation, routine_agent_id FROM agent_threads ORDER BY id`,
      );
      expect(threads).toEqual([
        { id: "ag1", user_id: "u1", kind: "routine", title: "Resumo da manha", project_id: "p2", situation: "routines", routine_agent_id: "ag1" },
        { id: "c-done", user_id: "u1", kind: "local", title: "Feita", project_id: null, situation: null, routine_agent_id: null },
        { id: "c-explicit", user_id: "u1", kind: "chat", title: null, project_id: null, situation: "awaiting_review", routine_agent_id: null },
        { id: "c-later", user_id: "u1", kind: "chat", title: "Depois", project_id: null, situation: "reserved", routine_agent_id: null },
        { id: "c-plain", user_id: "u1", kind: "chat", title: "Comum", project_id: "p1", situation: null, routine_agent_id: null },
        { id: "c-review", user_id: "u1", kind: "chat", title: "Revisar", project_id: "p1", situation: "awaiting_review", routine_agent_id: null },
        { id: "deploy-1", user_id: "u1", kind: "run", title: "Deploy 12", project_id: null, situation: null, routine_agent_id: null },
        { id: "edit-1", user_id: "u2", kind: "run", title: "mudar titulo", project_id: null, situation: null, routine_agent_id: null },
        { id: "general-1", user_id: "u1", kind: "run", title: "pinte a sala", project_id: null, situation: "awaiting_review", routine_agent_id: null },
        { id: "voice-1", user_id: "u1", kind: "run", title: "criar tarefa dentista", project_id: "p1", situation: "reserved", routine_agent_id: null },
      ]);
      const owners = await upgraded.all<{ id: string; thread_id: string }>(sql`SELECT id, thread_id FROM agent_runs ORDER BY id`);
      expect(Object.fromEntries(owners.map((run) => [run.id, run.thread_id]))).toEqual({
        "turn-1": "c-plain", "turn-2": "c-plain", "fire-1": "ag1", "fire-2": "ag1",
        "voice-1": "voice-1", "edit-1": "edit-1", "deploy-1": "deploy-1", "general-1": "general-1",
      });
      // Uma execucao sem thread e recusada de agora em diante, no insert e na troca.
      await expect(upgraded.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('orphan', 'u1', 'voice')`)).rejects.toThrow(/thread_id is required/);
      await expect(upgraded.execute(sql`UPDATE agent_runs SET thread_id = NULL WHERE id = 'voice-1'`)).rejects.toThrow(/thread_id is required/);
      // Apagar a thread apaga as execucoes dela.
      await upgraded.execute(sql`PRAGMA foreign_keys = ON`);
      await upgraded.execute(sql`DELETE FROM agent_threads WHERE id = 'c-plain'`);
      expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_runs WHERE thread_id = 'c-plain'`)).toEqual({ n: 0 });
    } finally {
      upgraded.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a rotina e unica por agente e usuario", async () => {
    temp = openTempAgentsDatabase();
    await temp.database.execute(sql`INSERT INTO agent_threads (id, user_id, kind, routine_agent_id) VALUES ('t1', 'u1', 'routine', 'ag1')`);
    await expect(
      temp.database.execute(sql`INSERT INTO agent_threads (id, user_id, kind, routine_agent_id) VALUES ('t2', 'u1', 'routine', 'ag1')`),
    ).rejects.toThrow(/UNIQUE/);
    await expect(
      temp.database.execute(sql`INSERT INTO agent_threads (id, user_id, situation) VALUES ('t3', 'u1', 'archived')`),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("a migration 0003 (Aguardando resposta) sobre um agents.db que ja tem a 0002", () => {
  it("reconstroi agent_runs sem perder linha, filhas, indices nem gatilhos, e passa a aceitar awaiting_user so na execucao", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    const path = join(dir, "agents.sqlite");
    try {
      const old = openMigratedDatabase(path, { migrations: agentsMigrations().slice(0, 3) as Migration[] });
      await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES ('ag1', 'u1', 'Resumo')`);
      await old.execute(sql`INSERT INTO agent_conversations (id, user_id, kind) VALUES ('c1', 'u1', 'chat')`);
      await old.execute(sql`INSERT INTO agent_threads (id, user_id, kind) VALUES ('c1', 'u1', 'chat'), ('r2', 'u1', 'run')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, kind, status, conversation_id, thread_id, external_key, meta, phase, payload, finished_at)
        VALUES ('r1', 'u1', 'chat-turn', 'succeeded', 'c1', 'c1', 'k1', '{"title":"Um"}', 'done', '{"text":"oi"}', '2026-12-01T00:00:00.000Z')`);
      await old.execute(sql`INSERT INTO agent_runs (id, user_id, kind, thread_id) VALUES ('r2', 'u1', 'voice', 'r2')`);
      await old.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r1', 1, 'run.queued', '{}')`);
      await old.execute(sql`INSERT INTO agent_jobs (id, run_id, user_id, kind) VALUES ('j1', 'r1', 'u1', 'chat-turn')`);
      await old.execute(sql`INSERT INTO agent_schedules (agent_id, user_id, schedule, last_run_id) VALUES ('ag1', 'u1', '{}', 'r2')`);
      const before = old.handle
        .prepare("SELECT name, type FROM sqlite_schema WHERE tbl_name = 'agent_runs' AND type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all();
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const after = upgraded.handle
          .prepare("SELECT name, type FROM sqlite_schema WHERE tbl_name = 'agent_runs' AND type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name")
          .all();
        // A 0017 acrescenta o gatilho da origem; os de antes continuam.
        expect(after.filter((entry) => (entry as { name: string }).name !== "agent_runs_origin_only_rises")).toEqual(before);
        const columns = (upgraded.handle.prepare("PRAGMA table_info(agent_runs)").all() as { name: string }[]).map((row) => row.name);
        expect(columns).toEqual([
          "id", "user_id", "agent_id", "kind", "project_id", "status", "payload", "result", "error", "created_at", "updated_at",
          "started_at", "finished_at", "phase", "conversation_id", "external_key", "meta", "thread_id", "outside_content_removed_at", "origin",
        ]);
        expect(await upgraded.get(sql`SELECT * FROM agent_runs WHERE id = 'r1'`)).toMatchObject({
          status: "succeeded", conversation_id: "c1", thread_id: "c1", external_key: "k1", meta: '{"title":"Um"}', phase: "done",
          payload: '{"text":"oi"}', finished_at: "2026-12-01T00:00:00.000Z",
        });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_runs`)).toEqual({ n: 2 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_run_events`)).toEqual({ n: 1 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_jobs`)).toEqual({ n: 1 });
        expect(await upgraded.get(sql`SELECT last_run_id AS id FROM agent_schedules`)).toEqual({ id: "r2" });

        // A execucao aceita o status novo; o job e o resto do esquema seguem como eram.
        await upgraded.execute(sql`UPDATE agent_runs SET status = 'awaiting_user' WHERE id = 'r2'`);
        await expect(upgraded.execute(sql`UPDATE agent_runs SET status = 'paused' WHERE id = 'r2'`)).rejects.toThrow(/CHECK/);
        await expect(upgraded.execute(sql`UPDATE agent_jobs SET status = 'awaiting_user' WHERE id = 'j1'`)).rejects.toThrow(/CHECK/);
        await expect(upgraded.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('orphan', 'u1', 'voice')`)).rejects.toThrow(/thread_id is required/);

        // As chaves estrangeiras apontam para a tabela nova: apagar a thread leva a execucao, o log e o job em cascata.
        await upgraded.execute(sql`PRAGMA foreign_keys = ON`);
        await upgraded.execute(sql`DELETE FROM agent_threads WHERE id = 'c1'`);
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_runs WHERE id = 'r1'`)).toEqual({ n: 0 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_run_events`)).toEqual({ n: 0 });
        expect(await upgraded.get(sql`SELECT count(*) AS n FROM agent_jobs`)).toEqual({ n: 0 });
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a migration 0004 (thread da tarefa de uma vez) sobre um agents.db que ja tem a 0003", () => {
  it("poe a de uma vez em Reservadas (espera) ou Aguardando revisao (terminou) e deixa a recorrente e o decidido como estao", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    const path = join(dir, "agents.sqlite");
    try {
      const old = openMigratedDatabase(path, { migrations: agentsMigrations().slice(0, 4) as Migration[] });
      const once = '{"mode":"once"}';
      const repeat = '{"mode":"repeat","frequency":"daily"}';
      for (const id of ["pending", "done", "open", "failed", "settled", "repeat", "decided"]) {
        await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES (${id}, 'u1', ${id})`);
        await old.execute(sql`INSERT INTO agent_threads (id, user_id, kind, situation, routine_agent_id) VALUES (${id}, 'u1', 'routine', 'routines', ${id})`);
      }
      const run = (id: string, agent: string, status: string) =>
        old.execute(sql`INSERT INTO agent_runs (id, user_id, agent_id, kind, status, thread_id) VALUES (${id}, 'u1', ${agent}, 'scheduled-run', ${status}, ${agent})`);
      await run("r-done", "done", "succeeded");
      await run("r-open", "open", "running");
      await run("r-failed", "failed", "failed");
      await run("r-settled", "settled", "failed");
      await run("r-decided", "decided", "succeeded");
      const schedule = (agent: string, mode: string, lastRunId: string | null, meta = "{}", nextRunAt: string | null = null) =>
        old.execute(
          sql`INSERT INTO agent_schedules (agent_id, user_id, schedule, last_run_id, next_run_at, meta) VALUES (${agent}, 'u1', ${mode}, ${lastRunId}, ${nextRunAt}, ${meta})`,
        );
      await schedule("pending", once, null, "{}", "2026-12-20T10:00:00.000Z");
      await schedule("done", once, "r-done");
      await schedule("open", once, "r-open");
      await schedule("failed", once, "r-failed");
      await schedule("settled", once, "r-settled", '{"settledRunId":"r-settled"}');
      await schedule("repeat", repeat, null, "{}", "2026-12-20T10:00:00.000Z");
      await schedule("decided", once, "r-decided");
      // A pessoa ja tinha decidido esta: nao esta em Rotinas, fica.
      await old.execute(sql`UPDATE agent_threads SET situation = 'finished' WHERE id = 'decided'`);
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const rows = await upgraded.all<{ id: string; situation: string }>(sql`SELECT id, situation FROM agent_threads ORDER BY id`);
        expect(Object.fromEntries(rows.map((row) => [row.id, row.situation]))).toEqual({
          pending: "reserved",
          done: "awaiting_review",
          open: "reserved",
          failed: "reserved",
          settled: "awaiting_review",
          repeat: "routines",
          decided: "finished",
        });
        // A que terminou guarda a marca: uma execucao que fechar depois nao a promove de novo.
        const marked = await upgraded.all<{ agent_id: string }>(sql`SELECT agent_id FROM agent_schedules WHERE json_extract(meta, '$.threadPromoted') = 1 ORDER BY agent_id`);
        expect(marked.map((row) => row.agent_id)).toEqual(["decided", "done", "settled"]);
      } finally {
        upgraded.close();
      }

      // Idempotente: uma segunda passada nao muda nada.
      const again = openAgentsDatabase(path);
      try {
        expect(await again.get(sql`SELECT situation FROM agent_threads WHERE id = 'done'`)).toEqual({ situation: "awaiting_review" });
      } finally {
        again.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a migration 0005 (Executar agora aberto sobre a de uma vez) sobre um agents.db que ja rodou a 0004", () => {
  it("marca so a de uma vez cujo disparo original acabou, sem mexer na situacao da thread", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    const path = join(dir, "agents.sqlite");
    try {
      const old = openMigratedDatabase(path, { migrations: agentsMigrations().slice(0, 5) as Migration[] });
      const ids = ["rerun", "rerun-kept", "rerun-armed", "rerun-noretry", "rerun-acted", "rerun-failed", "retrying", "rerun-only", "marked", "regen-failed", "regen-done"];
      for (const id of ids) {
        await old.execute(sql`INSERT INTO agents (id, user_id, name) VALUES (${id}, 'u1', ${id})`);
        await old.execute(sql`INSERT INTO agent_threads (id, user_id, kind, situation, routine_agent_id) VALUES (${id}, 'u1', 'routine', 'reserved', ${id})`);
      }
      // "Executar agora" (`payload.trigger = 'manual'`) toma o lugar de `last_run_id`; a agenda e a nova tentativa nao.
      // `created_at` cresce a cada chamada: a geracao do agendamento sai da ordem em que as execucoes nasceram.
      let tick = 0;
      const run = (id: string, agent: string, status: string, trigger: string, attempt = 1, meta: Record<string, unknown> = {}) =>
        old.execute(
          sql`INSERT INTO agent_runs (id, user_id, agent_id, kind, status, thread_id, payload, meta, created_at) VALUES (${id}, 'u1', ${agent}, 'scheduled-run', ${status}, ${agent}, ${JSON.stringify({ trigger, attempt })}, ${JSON.stringify(meta)}, ${new Date(Date.UTC(2026, 11, 1, 0, 0, tick++)).toISOString()})`,
        );
      await run("r-rerun-orig", "rerun", "succeeded", "schedule");
      await run("r-rerun-manual", "rerun", "running", "manual");
      // Desistiu: a ultima tentativa (a quarta) falhou, e o varredor assentou sem armar nada.
      await run("r-kept-first", "rerun-kept", "failed", "schedule");
      await run("r-kept-orig", "rerun-kept", "failed", "retry", 4);
      await run("r-kept-manual", "rerun-kept", "queued", "manual");
      // Armou nova tentativa (primeira falha, nada a impedir) e o "Executar agora" tomou o lugar dela: a thread nunca foi promovida.
      await run("r-armed-orig", "rerun-armed", "failed", "schedule");
      await run("r-armed-manual", "rerun-armed", "running", "manual");
      // Desistiu por outro motivo que o dado ainda mostra: marcada sem volta, ou agiu (`entity.touched`).
      await run("r-noretry-orig", "rerun-noretry", "failed", "schedule", 1, { noRetry: true });
      await run("r-noretry-manual", "rerun-noretry", "running", "manual");
      await run("r-acted-orig", "rerun-acted", "failed", "schedule");
      await run("r-acted-manual", "rerun-acted", "running", "manual");
      await old.execute(sql`INSERT INTO agent_run_events (run_id, seq, type, payload) VALUES ('r-acted-orig', 1, 'entity.touched', '{}')`);
      await run("r-failed-orig", "rerun-failed", "failed", "schedule");
      await run("r-failed-manual", "rerun-failed", "running", "manual");
      await run("r-retrying-orig", "retrying", "failed", "schedule");
      await run("r-retrying-retry", "retrying", "running", "retry");
      await run("r-only-manual", "rerun-only", "running", "manual");
      await run("r-marked-orig", "marked", "succeeded", "schedule");
      await run("r-marked-manual", "marked", "running", "manual");
      // Reagendadas depois de um disparo que deu certo (as execucoes antigas ficam). Na primeira, o disparo novo falhou e armou
      // nova tentativa, que o "Executar agora" apagou: so o sucesso de antes diz que acabou, e ele e de outra geracao. Na segunda, o
      // disparo novo deu certo: acabou de verdade.
      await run("r-regen-failed-old", "regen-failed", "succeeded", "schedule");
      await run("r-regen-failed-orig", "regen-failed", "failed", "schedule");
      await run("r-regen-failed-manual", "regen-failed", "running", "manual");
      await run("r-regen-done-old", "regen-done", "succeeded", "schedule");
      await run("r-regen-done-orig", "regen-done", "succeeded", "schedule");
      await run("r-regen-done-manual", "regen-done", "running", "manual");
      const once = '{"mode":"once"}';
      const schedule = (agent: string, lastRunId: string, meta = "{}") =>
        old.execute(sql`INSERT INTO agent_schedules (agent_id, user_id, schedule, last_run_id, meta) VALUES (${agent}, 'u1', ${once}, ${lastRunId}, ${meta})`);
      await schedule("rerun", "r-rerun-manual");
      // Falha que desistiu: a thread ja foi promovida. Falha que armou nova tentativa (o manual a apagou, o `settledRunId`
      // ficou) ou que nao chegou a assentar: nao foi promovida.
      await schedule("rerun-kept", "r-kept-manual", '{"settledRunId":"r-kept-orig"}');
      await schedule("rerun-armed", "r-armed-manual", '{"settledRunId":"r-armed-orig"}');
      await schedule("rerun-noretry", "r-noretry-manual", '{"settledRunId":"r-noretry-orig"}');
      await schedule("rerun-acted", "r-acted-manual", '{"settledRunId":"r-acted-orig"}');
      await schedule("rerun-failed", "r-failed-manual");
      await schedule("retrying", "r-retrying-retry");
      await schedule("rerun-only", "r-only-manual");
      await schedule("marked", "r-marked-manual", '{"threadPromoted":true,"other":1}');
      await schedule("regen-failed", "r-regen-failed-manual", '{"settledRunId":"r-regen-failed-orig","threadPromoted":false}');
      await schedule("regen-done", "r-regen-done-manual", '{"threadPromoted":false}');
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        const marked = await upgraded.all<{ agent_id: string }>(sql`SELECT agent_id FROM agent_schedules WHERE json_extract(meta, '$.threadPromoted') = 1 ORDER BY agent_id`);
        // O disparo original acabou (certo, ou falha em que o varredor desistiu) e so o manual esta aberto: marca. Falha que armou nova tentativa, falha sem assentar, nova tentativa aberta e manual sem original: nao. O sucesso de uma geracao anterior (reagendada) nao conta, so o da atual.
        expect(marked.map((row) => row.agent_id)).toEqual(["marked", "regen-done", "rerun", "rerun-acted", "rerun-kept", "rerun-noretry"]);
        expect(await upgraded.get(sql`SELECT json_extract(meta, '$.other') AS other FROM agent_schedules WHERE agent_id = 'marked'`)).toEqual({ other: 1 });
        const rows = await upgraded.all<{ situation: string }>(sql`SELECT situation FROM agent_threads`);
        expect(rows.every((row) => row.situation === "reserved")).toBe(true);
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a migration 0006 (guias das conexoes composio) sobre um agents.db que ja tem a 0005", () => {
  it("cria a tabela composio_toolkit_guides com as restricoes de status e json mantendo os dados anteriores", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    try {
      const path = join(dir, "agents.sqlite");
      const until0005 = agentsMigrations().slice(0, 6);
      expect(until0005.map((m) => m.name).at(-1)).toBe("0005_executar_agora_sobre_de_uma_vez.sql");

      const old = openMigratedDatabase(path, { migrations: until0005 });
      await old.execute(sql`INSERT INTO agent_threads (id, user_id) VALUES ('t1', 'u1')`);
      await old.execute(sql`INSERT INTO agent_runs (id, thread_id, user_id, kind) VALUES ('r1', 't1', 'u1', 'general-agent')`);
      const hasTableBefore = await old.get(
        sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'composio_toolkit_guides'`,
      );
      expect(hasTableBefore).toBeUndefined();
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        expect(await upgraded.get(sql`SELECT id FROM agent_runs WHERE id = 'r1'`)).toEqual({ id: "r1" });
        const columns = (upgraded.handle.prepare("PRAGMA table_info(composio_toolkit_guides)").all() as { name: string }[]).map((c) => c.name);
        expect(columns).toEqual([
          "toolkit_slug",
          "status",
          "guide_json",
          "tool_count",
          "run_id",
          "error",
          "generated_at",
          "updated_at",
        ]);
        await expect(
          upgraded.execute(
            sql`INSERT INTO composio_toolkit_guides (toolkit_slug, status, updated_at) VALUES ('gmail', 'invalid', '2026-12-16T00:00:00.000Z')`,
          ),
        ).rejects.toThrow(/CHECK/);
        await expect(
          upgraded.execute(
            sql`INSERT INTO composio_toolkit_guides (toolkit_slug, status, guide_json, updated_at) VALUES ('gmail', 'ready', '[]', '2026-12-16T00:00:00.000Z')`,
          ),
        ).rejects.toThrow(/CHECK/);
      } finally {
        upgraded.close();
      }
      openUpToDateAgentsDatabase(path).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a migration 0007 (interrupcoes de jobs) sobre um agents.db que ja tem a 0006", () => {
  it("da a cada job, o que ja existia tambem, zero interrupcoes e o teto padrao de 10", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
    try {
      const path = join(dir, "agents.sqlite");
      const until0006 = agentsMigrations().slice(0, 7);
      expect(until0006.map((m) => m.name).at(-1)).toBe("0006_guias_conexoes_composio.sql");

      const old = openMigratedDatabase(path, { migrations: until0006 });
      await old.execute(sql`INSERT INTO agent_threads (id, user_id) VALUES ('t1', 'u1')`);
      await old.execute(sql`INSERT INTO agent_runs (id, thread_id, user_id, kind) VALUES ('r1', 't1', 'u1', 'general-agent')`);
      await old.execute(sql`INSERT INTO agent_jobs (id, run_id, user_id, kind, attempts) VALUES ('j1', 'r1', 'u1', 'general-agent', 2)`);
      old.close();

      const upgraded = openAgentsDatabase(path);
      try {
        expect(await upgraded.get(sql`SELECT attempts, interruptions, max_interruptions FROM agent_jobs WHERE id = 'j1'`)).toEqual({
          attempts: 2,
          interruptions: 0,
          max_interruptions: 10,
        });
      } finally {
        upgraded.close();
      }
      openUpToDateAgentsDatabase(path).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
