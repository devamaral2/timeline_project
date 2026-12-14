import { DatabaseSync, loadMigrations, migrateDatabase, pendingMigrations } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0020` (spec #346, ticket #354) apaga de `app.db` tudo o que pertencia ao trabalho de agente de antes da
 * migracao para o `agents.db`, e reconstroi `tasks` so com o que a pessoa usa. O dono autorizou a perda ("pode apagar":
 * fase de desenvolvimento, sem dados de producao); o teste prova EXATAMENTE o que some e o que sobrevive.
 *
 * O banco do teste tem a forma da `0019`, com uma tarefa de agente de cada tipo, entradas, relacoes, filas, conversas
 * locais e linhas de deploy, e tarefas de pessoa com relacoes, etiquetas, serie e artefatos.
 */
const CONTRACTION = "0020_contracao_do_trabalho_de_agente.sql";
const migrations = loadMigrations(APP_MIGRATIONS_DIR);
const index = migrations.findIndex((migration) => migration.name === CONTRACTION);
/** Ate a 0020 inclusive: as seguintes (a 0021 troca os status) tem o teste proprio. */
const upToContraction = migrations.slice(0, index + 1);

const AGENT_KINDS = [
  "request", "chat", "save_content", "save_content_with_transcription", "search_request", "build_request",
  "inquiry_request", "review_request", "cron", "cron_run", "deploy", "step",
] as const;

/** Os ids das tarefas de pessoa: o que tem de sobreviver. */
const HUMAN_IDS = ["h-comum", "h-longa", "h-mae", "h-filha", "h-serie", "h-guardada", "h-referencia", "h-ligada-ao-agente", "h-apagada"];

function databaseBefore(): DatabaseSync {
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });
  db.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('p1', 'user-1', 'diario', 1, 'wave'), ('p2', 'user-2', 'diario', 1, 'wave');
    INSERT INTO recurrences (id, user_id, project_id, freq, time_of_day, starts_on, template) VALUES ('serie', 'user-1', 'p1', 'daily', '18:00', '2026-11-01', '{}');
    INSERT INTO tags (id, user_id, name) VALUES ('tag-a', 'user-1', 'casa');

    -- Tarefas de pessoa: o que tem de sobreviver, com tudo o que a 0019 acrescentou.
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name, description, location, priority, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, long_running, data, revision, created_at, updated_at, deleted_at, created_by_run_id, idempotency_key) VALUES
      ('h-comum', 'user-1', 'p1', 'human', 'common', 'todo', 'Comprar pao', 'Integral', 'Padaria', 'high', '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z', NULL, '[15]', 0, '{"a":1}', 3, '2026-11-01T08:00:00.000Z', '2026-11-01T09:00:00.000Z', NULL, NULL, NULL),
      ('h-longa', 'user-1', 'p1', 'human', 'training', 'doing', 'Projeto longo', '', NULL, 'medium', NULL, '2026-12-01T00:00:00.000Z', NULL, '[]', 1, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-mae', 'user-1', 'p1', 'human', 'common', 'todo', 'Mae', '', NULL, 'medium', NULL, NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-filha', 'user-1', 'p1', 'human', 'meal', 'done', 'Filha', '', NULL, 'low', NULL, NULL, '2026-11-02T12:00:00.000Z', '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-serie', 'user-1', 'p1', 'human', 'sleep', 'missed', 'Dormir', '', NULL, 'medium', NULL, NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-guardada', 'user-1', 'p1', 'human', 'common', 'todo', 'Veio de um agente', '', NULL, 'medium', NULL, NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, 'run-1', 'run-1:chamada-1'),
      ('h-referencia', 'user-2', 'p2', 'human', 'common', NULL, 'Referencia', '', NULL, 'medium', '2026-11-03T10:00:00.000Z', NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-ligada-ao-agente', 'user-1', 'p1', 'human', 'common', 'todo', 'Ligada a um pedido', '', NULL, 'medium', NULL, NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', NULL, NULL, NULL),
      ('h-apagada', 'user-1', 'p1', 'human', 'common', 'cancel', 'Apagada', '', NULL, 'medium', NULL, NULL, NULL, '[]', 0, '{}', 1, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', '2026-11-05T00:00:00.000Z', NULL, NULL);
    UPDATE tasks SET recurrence_id = 'serie', occurrence_on = '2026-11-02' WHERE id = 'h-serie';

    -- Tarefas de agente: UMA de cada tipo, em status e situacao que os CHECKs da 0019 aceitam.
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, situation, name) VALUES
      ('a-request', 'user-1', 'p1', 'agent', 'request', 'completed', 'to_review', 'Pedido'),
      ('a-chat', 'user-1', 'p1', 'agent', 'chat', 'failed', 'bookmarked', 'Conversa'),
      ('a-save', 'user-1', 'p1', 'agent', 'save_content', 'completed', NULL, 'Conteudo guardado'),
      ('a-save-yt', 'user-1', 'p1', 'agent', 'save_content_with_transcription', 'awaiting_transcription', NULL, 'Video'),
      ('a-search', 'user-1', 'p1', 'agent', 'search_request', 'running', NULL, 'Busca'),
      ('a-build', 'user-1', 'p1', 'agent', 'build_request', 'queued', NULL, 'Construcao'),
      ('a-inquiry', 'user-1', 'p1', 'agent', 'inquiry_request', 'cancelled', 'reviewed', 'Consulta'),
      ('a-review', 'user-1', 'p1', 'agent', 'review_request', 'interrupted', NULL, 'Revisao'),
      ('a-cron', 'user-1', 'p1', 'agent', 'cron', 'queued', NULL, 'Agendada'),
      ('a-cron-run', 'user-2', 'p2', 'agent', 'cron_run', 'completed', NULL, 'Execucao'),
      ('a-deploy', 'user-1', 'p1', 'agent', 'deploy', 'rolled_back', NULL, 'Deploy'),
      ('a-step', 'user-1', 'p1', 'agent', 'step', 'waiting', NULL, 'Passo'),
      ('a-apagada', 'user-1', 'p1', 'agent', 'request', 'completed', NULL, 'Pedido apagado');
    UPDATE tasks SET deleted_at = '2026-11-05T00:00:00.000Z' WHERE id = 'a-apagada';
    UPDATE tasks SET created_by_run_id = 'run-2', idempotency_key = 'run-2:chamada-9' WHERE id = 'a-request';

    INSERT INTO artifacts (id, user_id, project_id, type, name, data, created_by_run_id, idempotency_key) VALUES
      ('art-humano', 'user-1', 'p1', 'text', 'Nota minha', '{"body":"a"}', NULL, NULL),
      ('art-do-agente', 'user-1', 'p1', 'text', 'Criado por uma execucao', '{"body":"b"}', 'run-1', 'run-1:chamada-2'),
      ('art-do-pedido', 'user-1', 'p1', 'text', 'Ligado so a um pedido', '{"body":"c"}', NULL, NULL);
    INSERT INTO tags (id, user_id, name) VALUES ('tag-b', 'user-1', 'trabalho');
    INSERT INTO task_tags (task_id, tag_id) VALUES ('h-comum', 'tag-a'), ('a-request', 'tag-a'), ('a-chat', 'tag-b');

    INSERT INTO task_task_relation (from_task_id, to_task_id, relation) VALUES
      ('h-mae', 'h-filha', 'subtask'),
      ('h-comum', 'h-serie', 'follow_up'),
      ('h-ligada-ao-agente', 'a-request', 'generates'),
      ('a-request', 'h-comum', 'updates'),
      ('a-request', 'a-step', 'step'),
      ('a-cron', 'a-cron-run', 'subtask');
    INSERT INTO task_artifact_relation (task_id, artifact_id, relation, position) VALUES
      ('h-comum', 'art-humano', 'uses', 0),
      ('h-comum', 'art-do-agente', 'creates', 1),
      ('a-request', 'art-do-pedido', 'creates', 0),
      ('a-request', 'art-humano', 'updates', 1);

    INSERT INTO task_entries (id, task_id, user_id, kind, role, content) VALUES
      ('e1', 'a-chat', 'user-1', 'message', 'user', 'oi'),
      ('e2', 'a-chat', 'user-1', 'message', 'agent', 'ola'),
      ('e3', 'a-request', 'user-1', 'result', NULL, 'feito');
    INSERT INTO jobs (id, kind, user_id, actor_id, task_id, payload, dedupe_key, status) VALUES
      ('j1', 'hermes-turn', 'user-1', 'user-1', 'a-chat', '{}', 'k1', 'queued'),
      ('j2', 'food-generation', 'user-1', 'user-1', NULL, '{}', 'k2', 'succeeded');
    INSERT INTO local_chats (user_id, session_id, task_id) VALUES ('user-1', 'sessao-1', 'a-chat');
    INSERT INTO deploy_runs (user_id, run_id, task_id, snapshot) VALUES ('user-1', 'run-deploy', 'a-deploy', '{}');
    INSERT INTO deploy_step_logs (user_id, run_id, step_id, received) VALUES ('user-1', 'run-deploy', 'build', 5);
    INSERT INTO deploy_log_chunks (user_id, run_id, step_id, disk_offset, disk_bytes, text, text_bytes) VALUES ('user-1', 'run-deploy', 'build', 0, 5, 'linha', 5);
    INSERT INTO idempotency_keys (user_id, scope, key, request_hash) VALUES ('user-1', 'tasks', 'k', 'h');`);
  return db;
}

const ids = (db: DatabaseSync, table: string, column = "id") =>
  (db.prepare(`SELECT ${column} AS v FROM ${table} ORDER BY ${column}`).all() as { v: string }[]).map((row) => row.v);
const tableNames = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
const columnsOf = (db: DatabaseSync, table: string) => (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((row) => row.name);

describe("a migration que apaga o trabalho de agente de app.db", () => {
  test("a fixture tem uma tarefa de agente de cada tipo antes da migration", () => {
    const db = databaseBefore();

    const kinds = (db.prepare("SELECT DISTINCT kind FROM tasks WHERE actor = 'agent' ORDER BY kind").all() as { kind: string }[]).map((row) => row.kind);
    expect(kinds).toEqual([...AGENT_KINDS].sort());
  });

  test("apaga TODA tarefa de agente e so ela: as de pessoa ficam com todos os campos", () => {
    const db = databaseBefore();
    const humanBefore = db
      .prepare(
        `SELECT id, revision, user_id, project_id, kind, status, priority, name, description, location, started_at, estimated_finish_at, finished_at,
           notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at,
           created_by_run_id, idempotency_key FROM tasks WHERE actor = 'human' ORDER BY id`,
      )
      .all();
    expect(humanBefore).toHaveLength(HUMAN_IDS.length);

    migrateDatabase(db, { migrations: upToContraction });

    expect(ids(db, "tasks")).toEqual([...HUMAN_IDS].sort());
    expect(db.prepare("SELECT * FROM tasks ORDER BY id").all()).toEqual(humanBefore);
    // A proveniencia e a chave da 0019 vao junto.
    expect(db.prepare("SELECT created_by_run_id AS run, idempotency_key AS key FROM tasks WHERE id = 'h-guardada'").get()).toEqual({ run: "run-1", key: "run-1:chamada-1" });
  });

  test("tasks perde actor e situation, e as tabelas do trabalho de agente somem", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations: upToContraction });

    expect(columnsOf(db, "tasks")).not.toContain("actor");
    expect(columnsOf(db, "tasks")).not.toContain("situation");
    expect(tableNames(db)).toEqual([
      "artifact_artifact_relation",
      "artifact_tags",
      "artifacts",
      "idempotency_keys",
      "project_colors",
      "project_glyph_categories",
      "project_glyphs",
      "projects",
      "recurrence_exceptions",
      "recurrences",
      "tags",
      "task_artifact_relation",
      "task_tags",
      "task_task_relation",
      "tasks",
    ]);
  });

  test("as relacoes e as etiquetas: so as que tocam uma tarefa de agente somem", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations: upToContraction });

    expect(db.prepare("SELECT from_task_id, to_task_id, relation FROM task_task_relation ORDER BY from_task_id, to_task_id").all()).toEqual([
      { from_task_id: "h-comum", to_task_id: "h-serie", relation: "follow_up" },
      { from_task_id: "h-mae", to_task_id: "h-filha", relation: "subtask" },
    ]);
    expect(db.prepare("SELECT task_id, artifact_id, relation, position FROM task_artifact_relation ORDER BY task_id, position").all()).toEqual([
      { task_id: "h-comum", artifact_id: "art-humano", relation: "uses", position: 0 },
      { task_id: "h-comum", artifact_id: "art-do-agente", relation: "creates", position: 1 },
    ]);
    expect(db.prepare("SELECT task_id, tag_id FROM task_tags").all()).toEqual([{ task_id: "h-comum", tag_id: "tag-a" }]);
  });

  test("nenhum artefato some, nem o que um agente criou nem o ligado so a um pedido; as chaves de idempotencia ficam", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations: upToContraction });

    // O catalogo global (alimentos e treinos) vem das migrations: so os artefatos desta fixture contam.
    expect((db.prepare("SELECT id FROM artifacts WHERE user_id IS NOT NULL ORDER BY id").all() as { id: string }[]).map((row) => row.id)).toEqual(["art-do-agente", "art-do-pedido", "art-humano"]);
    expect(db.prepare("SELECT created_by_run_id AS run, idempotency_key AS key FROM artifacts WHERE id = 'art-do-agente'").get()).toEqual({ run: "run-1", key: "run-1:chamada-2" });
    expect(ids(db, "projects")).toEqual(["p1", "p2"]);
    expect(ids(db, "tags")).toEqual(["tag-a", "tag-b"]);
    expect(ids(db, "recurrences")).toEqual(["serie"]);
    expect(db.prepare("SELECT count(*) AS n FROM idempotency_keys").get()).toEqual({ n: 1 });
  });

  test("nao sobra chave estrangeira solta e o esquema fecha", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations: upToContraction });

    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    const references = db.prepare("SELECT m.name AS tbl, f.\"table\" AS target FROM sqlite_schema m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table'").all() as { tbl: string; target: string }[];
    const existing = new Set(tableNames(db));
    expect(references.filter((row) => !existing.has(row.target))).toEqual([]);
  });

  test("tasks so aceita tarefa de pessoa: tipo e status de agente, e as colunas apagadas, sao recusados", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: upToContraction });
    const insert = (kind: string, status: string | null, extra = "") =>
      db.exec(`INSERT INTO tasks (id, user_id, project_id, kind, status, name${extra ? ", long_running, estimated_finish_at" : ""}) VALUES ('n-${kind}-${status}-${extra.length}', 'user-1', 'p1', '${kind}', ${status === null ? "NULL" : `'${status}'`}, 'x'${extra})`);

    for (const kind of AGENT_KINDS) expect(() => insert(kind, "todo"), kind).toThrow(/tasks_kind_valid/);
    for (const status of ["queued", "running", "completed", "rolled_back"]) expect(() => insert("common", status), status).toThrow(/tasks_status_valid/);
    expect(() => db.exec("INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('x', 'user-1', 'p1', 'human', 'common', 'todo', 'x')")).toThrow(/no column named actor/);
    insert("training", "doing");
    insert("common", null);
    // A tarefa longa continua exigindo status, e que nao seja `missed`, e sem serie.
    expect(() => insert("common", null, ", 1, '2026-12-01T00:00:00.000Z'")).toThrow(/tasks_long_running_shape/);
    expect(() => insert("common", "missed", ", 1, '2026-12-01T00:00:00.000Z'")).toThrow(/tasks_long_running_shape/);
  });

  test("os indices voltam, sem o dos pedidos, e a chave de idempotencia continua unica por usuario", () => {
    const db = databaseBefore();
    const before = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    expect(before).toContain("tasks_requests_idx");

    migrateDatabase(db, { migrations: upToContraction });

    const after = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    expect(after).toEqual(before.filter((name) => name !== "tasks_requests_idx"));
    const insert = (id: string, userId: string, key: string | null) =>
      db.prepare("INSERT INTO tasks (id, user_id, project_id, kind, status, name, idempotency_key) VALUES (?, ?, ?, 'common', 'todo', 'x', ?)").run(id, userId, userId === "user-1" ? "p1" : "p2", key);
    insert("n1", "user-2", "run-1:chamada-1");
    expect(() => insert("n2", "user-1", "run-1:chamada-1")).toThrow(/UNIQUE/);
    insert("n3", "user-1", "outra");
    expect(() => insert("n4", "user-1", "")).toThrow(/CHECK/);
  });

  test("rodar de novo e seguro: nada pendente, e o banco ja contraido nao muda", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: upToContraction });
    const snapshot = () => db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all();
    const schema = snapshot();
    const tasks = db.prepare("SELECT * FROM tasks ORDER BY id").all();

    migrateDatabase(db, { migrations: upToContraction });

    expect(pendingMigrations(db, upToContraction)).toEqual([]);
    expect(snapshot()).toEqual(schema);
    expect(db.prepare("SELECT * FROM tasks ORDER BY id").all()).toEqual(tasks);
  });

  test("um banco novo, sem nenhuma linha, migra ate o fim", () => {
    const db = new DatabaseSync(":memory:");

    migrateDatabase(db, { migrations: upToContraction });

    expect(ids(db, "tasks")).toEqual([]);
    expect(tableNames(db)).not.toContain("jobs");
  });
});
