import { c, jsonMerge, NOW, rowDecoder, sql } from "@repo/sqlite";
import {
  reschedule, scheduleOf, type CreatedFromChat, type ScheduledRun, type ScheduledTaskEdit, type ScheduledTasks,
  type StartDueRunResult, type StartRunResult, type UpdateScheduledTaskResult,
} from "../../../api-core/scheduled-tasks/scheduled-tasks";
import { isFinalAgentStatus } from "../../../domain/agent-status";
import { FINAL_AGENT_STATUSES, SUBTASK_RELATION, type Task } from "../../../domain";
import { AGENT_STATUSES } from "../../../domain/sets";
import { tasks } from "../database/tables";
import { resolveProjectId } from "../projects/resolve-project";
import { OPEN_REQUEST } from "../requests/agent-status-sql";
import { cancelRequest } from "../requests/request-store/request-close";
import type { Db, Tx } from "../shared/tx";
import { insertTaskAggregate } from "../tasks/repositories/sqlite-task.repository";
import { isDue, startDueRunIn, startRunIn } from "./scheduled-run";

const countRow = rowDecoder({ total: c.integer });
const idRow = rowDecoder({ id: c.text });
const editedRow = rowDecoder({ status: c.oneOf(AGENT_STATUSES), data: tasks.columns.data });
const dueRow = rowDecoder({ id: c.text, userId: c.text });
const createdRow = rowDecoder({ name: c.text, data: tasks.columns.data });
const runRow = rowDecoder({
  id: c.text,
  status: c.oneOf(AGENT_STATUSES),
  attempt: c.integer,
  startedAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
});

/** A tarefa agendada que o turno `origin` criou; a excluida tambem, para ela nao voltar. */
const createdByTurn = (userId: string, origin: string) =>
  sql`user_id = ${userId} AND kind = 'cron' AND data->>'createdFrom' = ${origin}`;

/** Quantas tarefas agendadas da pessoa estao ativas (em um status que nao e final). */
async function activeCount(tx: Tx, userId: string): Promise<number> {
  const [active] = await tx.all(
    sql`SELECT count(*) AS "total" FROM tasks
      WHERE user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL
        AND status NOT IN ${sql.in(FINAL_AGENT_STATUSES)}`,
    countRow,
  );
  return active?.total ?? 0;
}

export class SqliteScheduledTasks implements ScheduledTasks {
  constructor(private readonly db: Db) {}

  create(task: Task, maxActive: number): Promise<string | undefined> {
    return this.db.transaction(async (tx) => {
      const origin = task.data.createdFrom;
      if (typeof origin === "string") {
        const created = await tx.get(sql`SELECT id FROM tasks WHERE ${createdByTurn(task.userId, origin)}`, idRow);
        if (created) return created.id;
      }
      if ((await activeCount(tx, task.userId)) >= maxActive) return undefined;
      await insertTaskAggregate(tx, task);
      return task.id;
    });
  }

  async createdFrom(userId: string, origin: string): Promise<CreatedFromChat | undefined> {
    const [found] = await this.db.all(sql`SELECT name, data FROM tasks WHERE ${createdByTurn(userId, origin)}`, createdRow);
    const stored = found && scheduleOf({ kind: "cron", data: found.data as Record<string, unknown> });
    return stored ? { name: found.name, schedule: stored.schedule, ...(stored.nextRunAt ? { nextRunAt: stored.nextRunAt } : {}) } : undefined;
  }

  update(taskId: string, userId: string, edit: ScheduledTaskEdit, maxActive: number): Promise<UpdateScheduledTaskResult> {
    // A transacao do escritor unico: a varredura nao dispara o horario antigo no meio da troca.
    return this.db.transaction(async (tx) => {
      const current = await tx.get(sql`
        SELECT status, data FROM tasks
        WHERE id = ${taskId} AND user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL`, editedRow);
      if (!current) return "not_found";
      const stored = scheduleOf({ kind: "cron", data: current.data as Record<string, unknown> });
      const patch = reschedule(stored?.schedule, edit.schedule, edit.now);
      // So um agendamento novo tira a de uma unica vez das encerradas; ela volta a contar no teto.
      const revived = patch !== undefined && isFinalAgentStatus(current.status);
      if (revived && (await activeCount(tx, userId)) >= maxActive) return "limit";
      const projectId = await resolveProjectId(tx, { userId, projectId: edit.projectId ?? null });
      await tx.execute(sql`
        UPDATE tasks SET name = ${edit.name}, description = ${edit.description}, project_id = ${projectId},
          ${patch ? sql`data = ${jsonMerge(sql.raw("data"), patch)},` : sql.empty}
          ${revived ? sql`status = 'queued', finished_at = NULL,` : sql.empty}
          revision = revision + 1, updated_at = ${NOW}
        WHERE id = ${taskId}`);
      return "updated";
    });
  }

  remove(taskId: string, userId: string): Promise<string[] | undefined> {
    return this.db.transaction(async (tx) => {
      // A agendada sai primeiro: apagada, ela nao dispara, e o cancelamento da execucao nao a devolve a espera.
      const removed = await tx.execute(sql`
        UPDATE tasks SET deleted_at = ${NOW}, updated_at = ${NOW}
        WHERE id = ${taskId} AND user_id = ${userId} AND kind = 'cron' AND deleted_at IS NULL
        RETURNING id`);
      if (removed.rows.length === 0) return undefined;
      const runs = sql`SELECT to_task_id FROM task_task_relation WHERE from_task_id = ${taskId} AND relation = ${SUBTASK_RELATION}`;
      const open = await tx.all(
        sql`SELECT id FROM tasks WHERE id IN (${runs}) AND kind = 'cron_run' AND deleted_at IS NULL AND status IN ${OPEN_REQUEST}`,
        idRow,
      );
      const toStop: string[] = [];
      for (const run of open) toStop.push(...(await cancelRequest(this.db, run.id, tx)));
      await tx.execute(sql`
        UPDATE tasks SET deleted_at = ${NOW}, updated_at = ${NOW}
        WHERE id IN (${runs}) AND kind = 'cron_run' AND deleted_at IS NULL`);
      return toStop;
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
