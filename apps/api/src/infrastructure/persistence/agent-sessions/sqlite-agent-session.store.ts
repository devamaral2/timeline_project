import { sql, type Db } from "@repo/sqlite";
import type { AgentSessionStore, SessionEntryData } from "../../../api-core/agents/agent-session-store";
import { taskEntries } from "../database/tables";
import { appendEntry } from "../requests/request-store/request-entries";

/** A sessao do pi como entradas `session` da tarefa dona (migracao 0020): sem `turnId`, nunca alteradas. */
export class SqliteAgentSessionStore implements AgentSessionStore {
  constructor(private readonly database: Db) {}

  async load(taskId: string): Promise<SessionEntryData[]> {
    const rows = await this.database.all(sql`
      SELECT ${taskEntries.select()} FROM task_entries WHERE task_id = ${taskId} AND kind = 'session' ORDER BY id`, taskEntries);
    return rows.map((row) => row.data);
  }

  async append(taskId: string, entry: SessionEntryData): Promise<void> {
    await appendEntry(this.database, taskId, { kind: "session", data: entry });
  }
}
