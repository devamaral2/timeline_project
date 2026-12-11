import { AsyncLocalStorage } from "node:async_hooks";
import { monotonicFactory } from "ulid";
import { NOW, sql, type Tx } from "@repo/sqlite";

/** O que a fila precisa de uma transacao: executar SQL nela. */
export type JobTransaction = Pick<Tx, "execute">;

export interface EnqueueJobInput {
  kind: string;
  userId: string;
  actorId: string;
  /** O pedido ou o passo que o job executa. Todo job de IA tem um. */
  taskId?: string;
  payload: unknown;
  /** Um job por usuario, tipo e chave: enfileirar de novo devolve o que ja existe. */
  dedupeKey?: string;
  /** Jobs com a mesma chave rodam um por vez, em ordem de criacao. */
  concurrencyKey?: string;
}

export interface CurrentJob {
  id: string;
  token: string;
  createdAt?: Date;
  /** Tentativa em curso (1 = primeira). */
  attempts?: number;
  /** O job ja foi encerrado dentro de uma transacao de dominio. */
  completed?: boolean;
  /**
   * A gravacao confere o lease mas nao fecha o job: um agente com ferramentas grava varios lotes no mesmo job, que so
   * termina quando o handler termina.
   */
  keepOpen?: boolean;
}

/** Monotonico: os jobs criados no mesmo milissegundo (o `created_at` tem essa precisao) ordenam por id na ordem de criacao. */
const newJobId = monotonicFactory();

export const jobContext = new AsyncLocalStorage<CurrentJob>();

export function getCurrentJob(): CurrentJob | undefined {
  return jobContext.getStore();
}

/**
 * Encerra o job em curso na transacao que grava o dominio: ou as duas coisas
 * acontecem, ou nenhuma. Tem de ser a ultima operacao da transacao; se o lease
 * foi perdido ou o job foi cancelado, o erro desfaz as escritas. Fora de um job
 * nao faz nada. O job nao guarda resultado: ele mora na tarefa e nas entradas.
 */
export async function completeCurrentJob(tx: JobTransaction): Promise<void> {
  const context = jobContext.getStore();
  if (!context) return;
  if (context.keepOpen) {
    const live = await tx.execute(sql`
      SELECT id FROM jobs WHERE id = ${context.id} AND status = 'running' AND lease_token = ${context.token}
        AND lease_until > ${new Date()}`);
    if (live.rows.length !== 1) throw new Error("Job lease lost or cancelled");
    return;
  }
  const result = await tx.execute(sql`
    UPDATE jobs SET status = 'succeeded', error = NULL, progress = NULL, lease_until = NULL, updated_at = ${NOW}
    WHERE id = ${context.id} AND status = 'running' AND lease_token = ${context.token}
      AND lease_until > ${new Date()}
    RETURNING id`);
  if (result.rows.length !== 1) throw new Error("Job lease lost or cancelled");
  context.completed = true;
}

/**
 * O job em curso ainda e deste worker? Conferido na transacao que grava: a fila nao o tira dele antes do commit, e quem
 * o pegar depois ja le o que foi gravado. Fora de um job, sim.
 */
export async function holdsCurrentJob(tx: JobTransaction): Promise<boolean> {
  const context = jobContext.getStore();
  if (!context) return true;
  const result = await tx.execute(sql`
    UPDATE jobs SET updated_at = ${NOW}
    WHERE id = ${context.id} AND status = 'running' AND lease_token = ${context.token}
      AND lease_until > ${new Date()}
    RETURNING id`);
  return result.rows.length === 1;
}

/**
 * Cancela os jobs vivos das tarefas e devolve os ids, para o worker abortar os que esta rodando (`JobsService.abort`);
 * o que roda em outro processo para no proximo heartbeat.
 */
export async function cancelJobsInTransaction(tx: JobTransaction, taskIds: readonly string[], userId: string): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const result = await tx.execute<{ id: string }>(sql`
    UPDATE jobs SET status = 'cancelled', lease_until = NULL, progress = NULL, updated_at = ${NOW}
    WHERE task_id IN ${sql.in(taskIds)} AND user_id = ${userId} AND status IN ('queued', 'running') RETURNING id`);
  return result.rows.map((row) => row.id);
}

/** O recibo e o id do job gravado; a deduplicacao vale por usuario e tipo. */
export async function enqueueJobInTransaction(tx: JobTransaction, input: EnqueueJobInput): Promise<string> {
  if (!input.userId || !input.actorId) throw new Error("Jobs require authenticated ownership");
  const result = await tx.execute(sql`
    INSERT INTO jobs (id, kind, user_id, actor_id, task_id, payload, dedupe_key, concurrency_key)
    VALUES (${newJobId()}, ${input.kind}, ${input.userId}, ${input.actorId}, ${input.taskId ?? null},
      ${sql.json(input.payload)}, ${input.dedupeKey ?? null}, ${input.concurrencyKey ?? null})
    ON CONFLICT (user_id, kind, dedupe_key) DO UPDATE SET dedupe_key = excluded.dedupe_key
    RETURNING id`);
  return String(result.rows[0]?.id);
}
