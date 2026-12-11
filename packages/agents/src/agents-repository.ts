import { rowDecoder, sql } from "@repo/sqlite";
import type { Agent } from "./records";
import type { StoreContext } from "./store-context";
import { agentsTable } from "./tables";

const projection = agentsTable.select();
const decoder = rowDecoder(agentsTable.columns);

export interface NewAgent {
  userId: string;
  name: string;
  config?: unknown;
}

export class AgentsRepository {
  constructor(private readonly context: StoreContext) {}

  async create(input: NewAgent): Promise<Agent> {
    const { database, now, newId } = this.context;
    const id = newId();
    const at = now();
    await database.execute(
      sql`INSERT INTO agents (id, user_id, name, config, created_at, updated_at)
        VALUES (${id}, ${input.userId}, ${input.name}, ${sql.json(input.config ?? {})}, ${at}, ${at})`,
    );
    const created = await this.get(id, input.userId);
    if (!created) throw new Error(`Agent ${id} vanished after insert`);
    return created;
  }

  /** O agente do usuario; o de outro usuario nao existe para quem pergunta. */
  async get(id: string, userId: string): Promise<Agent | undefined> {
    return this.context.database.get(
      sql`SELECT ${projection} FROM agents WHERE id = ${id} AND user_id = ${userId}`,
      decoder,
    );
  }

  async list(userId: string): Promise<Agent[]> {
    return this.context.database.all(
      sql`SELECT ${projection} FROM agents WHERE user_id = ${userId} ORDER BY created_at, id`,
      decoder,
    );
  }
}
