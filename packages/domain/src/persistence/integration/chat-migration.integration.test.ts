import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0001_tarefa_de_chat` reconstroi a tabela `tasks` para o CHECK aceitar o tipo `chat`: nada do que ja
 * existia pode se perder nem soltar das tabelas que apontam para ela.
 */
test("a migration do tipo chat mantem as tarefas, as entradas, as relacoes, os jobs e os indices", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0001_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  db.exec(`
    INSERT INTO projects (id, user_id, name, personal) VALUES ('p1', 'user-1', 'diario', 1);
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES
      ('t1', 'user-1', 'p1', 'agent', 'request', 'completed', 'Pedido antigo'),
      ('t2', 'user-1', 'p1', 'agent', 'request', 'queued', 'Continuacao');
    INSERT INTO task_entries (id, task_id, user_id, kind, role, content) VALUES ('e1', 't1', 'user-1', 'message', 'user', 'oi');
    INSERT INTO task_task_relation (from_task_id, to_task_id, relation) VALUES ('t1', 't2', 'follow_up');
    INSERT INTO jobs (id, kind, user_id, actor_id, task_id, payload) VALUES ('j1', 'request-dispatch', 'user-1', 'user-1', 't2', '{}');`);
  expect(() => db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('c0', 'user-1', 'p1', 'agent', 'chat', 'queued', 'x')`))
    .toThrow(/tasks_kind_matches_actor/);

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  expect([count("tasks"), count("task_entries"), count("task_task_relation"), count("jobs")]).toEqual([2, 1, 1, 1]);
  db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('c1', 'user-1', 'p1', 'agent', 'chat', 'preparing', 'Conversa')`);
  expect(() => db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('c2', 'user-1', 'p1', 'human', 'chat', 'todo', 'x')`))
    .toThrow(/tasks_kind_matches_actor/);

  const indexes = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[])
    .map((row) => row.name);
  // Os indices da reconstrucao voltam (os de migrations posteriores nao existem ainda: o teste para nesta).
  expect(indexes).toEqual(expect.arrayContaining(["tasks_agenda_idx", "tasks_recurrence_occurrence_unique", "tasks_requests_idx", "tasks_tracked_idx", "tasks_user_live_idx"]));
  // As chaves estrangeiras seguem apontando para `tasks`: apagar a tarefa leva as entradas junto.
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("DELETE FROM tasks WHERE id = 't1'");
  expect([count("task_entries"), count("task_task_relation")]).toEqual([0, 0]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
