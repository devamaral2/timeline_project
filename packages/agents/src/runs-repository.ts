import { rowDecoder, sql } from "@repo/sqlite";
import type { AgentRun } from "./records";
import type { StoreContext } from "./store-context";
import { runsTable } from "./tables";

const projection = runsTable.select();
const decoder = rowDecoder(runsTable.columns);

export class RunsRepository {
  constructor(private readonly context: StoreContext) {}

  /** A execucao do usuario; com `userId` omitido, a de qualquer um (o worker, que ja tem o job na mao). */
  async get(id: string, userId?: string): Promise<AgentRun | undefined> {
    const owner = userId === undefined ? sql.empty : sql` AND user_id = ${userId}`;
    return this.context.database.get(sql`SELECT ${projection} FROM agent_runs WHERE id = ${id}${owner}`, decoder);
  }

  async list(userId: string, filter: { projectId?: string; limit?: number } = {}): Promise<AgentRun[]> {
    const project = filter.projectId === undefined ? sql.empty : sql` AND project_id = ${filter.projectId}`;
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_runs WHERE user_id = ${userId}${project}
        ORDER BY created_at DESC, id DESC LIMIT ${filter.limit ?? 50}`,
      decoder,
    );
  }
}
