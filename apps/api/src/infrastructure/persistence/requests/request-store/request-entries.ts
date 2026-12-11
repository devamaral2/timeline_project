import { sql, type SqlExecutor } from "@repo/sqlite";
import type { EntryKind, EntryRole } from "@repo/domain";
import { taskEntries, type TaskEntryRow } from "@repo/domain/persistence";
import { newOrderedId } from "@repo/domain/persistence";
import type { Executor, Row } from "./request-sql";

export type EntryRow = TaskEntryRow;

/** Acrescenta uma entrada à tarefa, com o dono dela. Entradas nunca mudam e nao contam como revisao. Numa conversa levam o `turnId`. */
export async function appendEntry(
  executor: Executor,
  taskId: string,
  entry: { kind: EntryKind; role?: EntryRole; content?: string; data?: Row },
  turnId?: string,
): Promise<void> {
  await executor.execute(sql`
    INSERT INTO task_entries (id, task_id, user_id, kind, role, content, data)
    SELECT ${newOrderedId()}, e.id, e.user_id, ${entry.kind}, ${entry.role ?? null}, ${entry.content ?? null},
      ${sql.json({ ...(entry.data ?? {}), ...(turnId ? { turnId } : {}) })}
    FROM tasks e WHERE e.id = ${taskId}`);
}

export async function entriesOf(executor: Pick<SqlExecutor, "all">, taskIds: readonly string[]): Promise<Map<string, EntryRow[]>> {
  const byTask = new Map<string, EntryRow[]>();
  if (taskIds.length === 0) return byTask;
  const rows = await executor.all(sql`
    SELECT ${taskEntries.select()} FROM task_entries WHERE task_id IN ${sql.in(taskIds)} ORDER BY id`, taskEntries);
  for (const row of rows) byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row]);
  return byTask;
}
