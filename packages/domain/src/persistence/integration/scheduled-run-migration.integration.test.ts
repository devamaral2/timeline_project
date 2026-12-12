import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * A migration `0018_execucao_agendada` reconstroi a tabela `tasks` para o CHECK aceitar o tipo `cron_run` (ADR 0036),
 * sem situacao e fora da agenda: nada do que ja existia pode se perder, e os seis indices voltam. A execucao que ja
 * existia como subtarefa `cron` de uma `cron` passa ao tipo novo.
 */
test("a migration do tipo cron_run mantem as tarefas e os indices, e a execucao antiga troca de tipo", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0018_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  db.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('p1', 'user-1', 'diario', 1, 'wave');
    INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES
      ('agendada', 'user-1', 'p1', 'agent', 'cron', 'queued', 'Resumo da manha'),
      ('execucao', 'user-1', 'p1', 'agent', 'cron', 'completed', 'Resumo da manha'),
      ('solta', 'user-1', 'p1', 'agent', 'cron', 'preparing', 'Sem execucao'),
      ('mae', 'user-1', 'p1', 'human', 'common', 'todo', 'Tarefa de pessoa'),
      ('filha', 'user-1', 'p1', 'agent', 'cron', 'queued', 'Agendada dentro de uma tarefa de pessoa');
    INSERT INTO task_task_relation (from_task_id, to_task_id, relation) VALUES
      ('agendada', 'execucao', 'subtask'),
      ('mae', 'filha', 'subtask');
    INSERT INTO task_entries (id, task_id, user_id, kind, role, content) VALUES ('e1', 'execucao', 'user-1', 'message', 'agent', 'feito');`);
  const run = (id: string, extra = "") =>
    db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name${extra ? ", situation" : ""}) VALUES ('${id}', 'user-1', 'p1', 'agent', 'cron_run', 'completed', 'Execucao'${extra})`);
  expect(() => run("antes")).toThrow(/tasks_kind_matches_actor/);
  // A 0017 reconstroi `artifacts` para os treinos do relogio (ADR 0035): fora de `tasks`, nada do esquema muda aqui.
  db.exec(`INSERT INTO artifacts (id, user_id, type, name, project_id) VALUES ('a1', 'user-1', 'walking_running', 'Corrida', 'p1')`);
  const outsideTasks = () => db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE tbl_name <> 'tasks' ORDER BY type, name").all();
  const before = outsideTasks();

  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  expect(outsideTasks()).toEqual(before);
  expect(db.prepare("SELECT id, type, project_id FROM artifacts WHERE id = 'a1'").all()).toEqual([{ id: "a1", type: "walking_running", project_id: "p1" }]);
  migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

  expect(db.prepare("SELECT id, kind FROM tasks ORDER BY id").all()).toEqual([
    { id: "agendada", kind: "cron" },
    { id: "execucao", kind: "cron_run" },
    { id: "filha", kind: "cron" },
    { id: "mae", kind: "common" },
    { id: "solta", kind: "cron" },
  ]);
  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  expect([count("task_task_relation"), count("task_entries")]).toEqual([2, 1]);

  run("nova");
  expect(() => run("revisada", ", 'to_review'")).toThrow(/tasks_situation_shape/);
  expect(() => db.exec(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES ('humana', 'user-1', 'p1', 'human', 'cron_run', 'todo', 'x')`))
    .toThrow(/tasks_kind_matches_actor/);

  const indexes = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[])
    .map((row) => row.name);
  // Os seis da reconstrucao voltam; migrations posteriores podem acrescentar os seus.
  expect(indexes).toEqual(expect.arrayContaining(["tasks_agenda_idx", "tasks_project_idx", "tasks_recurrence_occurrence_unique", "tasks_requests_idx", "tasks_tracked_idx", "tasks_user_live_idx"]));
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});
