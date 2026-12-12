import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0007_tarefa_de_deploy` reconstroi a tabela `tasks` para o CHECK aceitar o tipo `deploy` (fora da agenda e
 * sem situacao): nada do que ja existia pode se perder, e os seis indices voltam. Ela tambem cria a tabela da execucao.
 */
test("a migration do tipo deploy mantem as tarefas e os seis indices, e a tarefa de deploy nasce sem situacao", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0007_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  db.exec(`
    INSERT INTO projects (id, user_id, name, personal) VALUES ('p1', 'user-1', 'diario', 1);
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES
      ('t1', 'user-1', 'p1', 'agent', 'request', 'completed', 'Pedido antigo'),
      ('t2', 'user-1', 'p1', 'human', 'common', 'todo', 'Tarefa de pessoa');
    INSERT INTO task_entries (id, task_id, user_id, kind, role, content) VALUES ('e1', 't1', 'user-1', 'message', 'user', 'oi');`);
  expect(() => db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('d0', 'user-1', 'p1', 'agent', 'deploy', 'running', 'x')`))
    .toThrow(/tasks_kind_matches_actor/);

  migrateDatabase(db, { migrations });

  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  expect([count("tasks"), count("task_entries")]).toEqual([2, 1]);
  const deploy = (id: string, extra = "") =>
    db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name${extra ? ", situation" : ""}) VALUES ('${id}', 'user-1', 'p1', 'agent', 'deploy', 'completed', 'Deploy braid'${extra})`);
  deploy("d1");
  expect(() => deploy("d2", ", 'to_review'")).toThrow(/tasks_situation_shape/);
  expect(() => db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('d3', 'user-1', 'p1', 'human', 'deploy', 'todo', 'x')`))
    .toThrow(/tasks_kind_matches_actor/);

  const indexes = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[])
    .map((row) => row.name);
  // Os seis da reconstrucao voltam; migrations posteriores podem acrescentar os seus.
  expect(indexes).toEqual(expect.arrayContaining(["tasks_agenda_idx", "tasks_project_idx", "tasks_recurrence_occurrence_unique", "tasks_requests_idx", "tasks_tracked_idx", "tasks_user_live_idx"]));

  // A execucao pertence a tarefa de deploy: apagar a tarefa apaga o estado dela.
  db.exec("INSERT INTO deploy_runs (user_id, run_id, task_id, snapshot) VALUES ('user-1', 'run-1', 'd1', '{}')");
  expect(() => db.exec("INSERT INTO deploy_runs (user_id, run_id, task_id, snapshot) VALUES ('user-1', 'run-1', 'd1', '{}')")).toThrow(/UNIQUE|PRIMARY/);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("DELETE FROM tasks WHERE id = 'd1'");
  expect(count("deploy_runs")).toBe(0);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
