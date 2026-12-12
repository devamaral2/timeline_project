import { c, rowDecoder, sql } from "@repo/sqlite";
import type { CreatedByRunQuery } from "../../ports";
import type { Db } from "../shared/tx";

const idRow = rowDecoder({ id: c.text });

export class SqliteCreatedByRunQuery implements CreatedByRunQuery {
  constructor(private readonly db: Db) {}

  async taskIdsOf(userId: string, runId: string): Promise<string[]> {
    const rows = await this.db.all(
      sql`SELECT id FROM tasks WHERE user_id = ${userId} AND created_by_run_id = ${runId} AND deleted_at IS NULL
        ORDER BY created_at, id`,
      idRow,
    );
    return rows.map((row) => row.id);
  }

  async artifactIdsOf(userId: string, runId: string): Promise<string[]> {
    const rows = await this.db.all(
      sql`SELECT id FROM artifacts WHERE user_id = ${userId} AND created_by_run_id = ${runId} AND deleted_at IS NULL
        ORDER BY created_at, id`,
      idRow,
    );
    return rows.map((row) => row.id);
  }
}
