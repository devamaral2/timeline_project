import { c, rowDecoder, sql } from "@repo/sqlite";
import type { ScheduledRun, ScheduledTasks, StartDueRunResult, StartRunResult } from "../../../api-core/scheduled-tasks/scheduled-tasks";
import { FINAL_AGENT_STATUSES, SUBTASK_RELATION, type Task } from "../../../domain";
import { AGENT_STATUSES } from "../../../domain/sets";
import type { Db } from "../shared/tx";
import { insertTaskAggregate } from "../tasks/repositories/sqlite-task.repository";
import { isDue, startDueRunIn, startRunIn } from "./scheduled-run";

const countRow = rowDecoder({ total: c.integer });
const dueRow = rowDecoder({ id: c.text, userId: c.text });
const runRow = rowDecoder({
  id: c.text,
  status: c.oneOf(AGENT_STATUSES),
  attempt: c.integer,
  startedAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
});

export class SqliteScheduledTasks implements ScheduledTasks {
  constructor(private readonly db: Db) {}

  async create(task: Task, maxActive: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [active] = await tx.all(
        sql`SELECT count(*) AS "total" FROM tasks
          WHERE user_id = ${task.userId} AND kind = 'cron' AND deleted_at IS NULL
            AND status NOT IN ${sql.in(FINAL_AGENT_STATUSES)}`,
        countRow,
      );
      if ((active?.total ?? 0) >= maxActive) return false;
      await insertTaskAggregate(tx, task);
      return true;
    });
  }

  startRun(taskId: string, userId: string): Promise<StartRunResult> {
    // A transacao do escritor unico: dois disparos ao mesmo tempo nao abrem duas execucoes.
    return this.db.transaction((tx) => startRunIn(tx, taskId, userId));
  }

  dueTasks(now: Date): Promise<{ id: string; userId: string }[]> {
    return this.db.all(sql`SELECT id, user_id AS "userId" FROM tasks WHERE ${isDue(now)}`, dueRow);
  }

  startDueRun(taskId: string, userId: string, now: Date): Promise<StartDueRunResult> {
    return this.db.transaction((tx) => startDueRunIn(tx, taskId, userId, now));
  }

  async runsOf(taskId: string, limit: number): Promise<ScheduledRun[]> {
    const rows = await this.db.all(
      sql`SELECT t.id AS "id", t.status AS "status", coalesce(t.data->>'attempt', 1) AS "attempt",
          t.started_at AS "startedAt", t.finished_at AS "finishedAt"
        FROM task_task_relation r JOIN tasks t ON t.id = r.to_task_id
        WHERE r.from_task_id = ${taskId} AND r.relation = ${SUBTASK_RELATION} AND t.kind = 'cron_run' AND t.deleted_at IS NULL
        ORDER BY coalesce(t.started_at, t.created_at) DESC, t.id DESC
        LIMIT ${limit}`,
      runRow,
    );
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      attempt: row.attempt,
      ...(row.startedAt ? { startedAt: row.startedAt } : {}),
      ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    }));
  }
}
