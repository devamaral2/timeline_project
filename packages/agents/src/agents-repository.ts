import { rowDecoder, sql, type Tx } from "@repo/sqlite";
import { requestCancelIn } from "./jobs-repository";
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

export interface AgentPatch {
  name?: string;
  /** Troca a configuracao inteira; quem muda uma chave so le a configuracao e a manda de volta. */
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

  /** `undefined`: nao existe, ou e de outro usuario. */
  async update(id: string, userId: string, patch: AgentPatch): Promise<Agent | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const assignments = [sql`updated_at = ${now()}`];
      if (patch.name !== undefined) assignments.push(sql`name = ${patch.name}`);
      if (patch.config !== undefined) assignments.push(sql`config = ${sql.json(patch.config)}`);
      await tx.execute(sql`UPDATE agents SET ${sql.join(assignments)} WHERE id = ${id} AND user_id = ${userId}`);
      return tx.get(sql`SELECT ${projection} FROM agents WHERE id = ${id} AND user_id = ${userId}`, decoder);
    });
  }

  /**
   * Apaga o agente (e o agendamento dele, por cascata). As execucoes ficam, sem agente; as que estao abertas sao
   * canceladas na mesma transacao: a que espera na fila termina cancelada, e a que um worker roda recebe o pedido e
   * perde a posse quando ele o ve. `false`: nao existe, ou e de outro usuario.
   */
  async delete(id: string, userId: string): Promise<boolean> {
    const { database, now } = this.context;
    return database.transaction((tx) => deleteAgentIn(tx, this.context, id, userId, now(), { runs: "keep" }));
  }
}

/**
 * `AgentsRepository.delete` na transacao de quem chama. Com `runs: "remove"` (a tarefa agendada, que leva o historico
 * junto) apaga tambem as execucoes que ja nao estao abertas; a que um worker ainda roda fica, sem agente, ate ele ver o
 * cancelamento.
 */
export async function deleteAgentIn(tx: Tx, context: StoreContext, id: string, userId: string, at: Date, options: { runs: "keep" | "remove" }): Promise<boolean> {
  const owned = await tx.get(sql`SELECT 1 AS owned FROM agents WHERE id = ${id} AND user_id = ${userId}`);
  if (!owned) return false;
  const open = await tx.all(
    sql`SELECT id FROM agent_runs WHERE agent_id = ${id} AND status IN ('queued', 'running')`,
    rowDecoder({ id: agentsTable.columns.id }),
  );
  for (const run of open) await requestCancelIn(tx, context, run.id, userId, at);
  if (options.runs === "remove") {
    await tx.execute(sql`DELETE FROM agent_runs WHERE agent_id = ${id} AND status NOT IN ('queued', 'running')`);
    // A rotina vai junto; a que ainda tem uma execucao em andamento fica ate ela acabar (o worker ainda a le).
    await tx.execute(
      sql`DELETE FROM agent_threads WHERE routine_agent_id = ${id} AND user_id = ${userId}
        AND NOT EXISTS (SELECT 1 FROM agent_runs WHERE thread_id = agent_threads.id)`,
    );
  }
  await tx.execute(sql`DELETE FROM agents WHERE id = ${id}`);
  return true;
}
