/**
 * O registro de uso e a reserva da vaga gratis (spec #436, ADR 0068). Todo pedido ao agente grava um registro, preso ao id
 * da execucao, na **mesma transacao** que a cria (`enqueueInTransaction`), antes de qualquer modelo ser chamado; o limite olha
 * so os `free`. Quem devolve a vaga (#490) marca o registro e tira os devolvidos de `freeUsedIn`; quem passa a contar outro
 * tipo de pedido (#491) so passa `usage` ao enfileirar.
 */
import { rowDecoder, sql, type SqlExecutor, type Tx } from "@repo/sqlite";
import { FreeLimitReachedError } from "./errors";
import type { StoreContext } from "./store-context";
import { type UsageCredential, usageTable } from "./tables";

/** O que o pedido vai usar, decidido por quem o cria. */
export type UsageReservation =
  /** O uso gratis: o modelo do app que atende o pedido e o total que a pessoa tem. */
  | { credential: "free"; provider: string; model: string; limit: number }
  /** A credencial da pessoa (ou do administrador). Sem `provider` e `model` quando ela nao tem nenhum escolhido. */
  | { credential: "own" | "admin"; provider?: string; model?: string };

export interface UsageRecord {
  runId: string;
  userId: string;
  /** O tipo da execucao (`chat-turn`...). */
  kind: string;
  credential: UsageCredential;
  provider: string | null;
  model: string | null;
  /** As chamadas ao modelo do agente ja feitas num pedido gratis. */
  steps: number;
  createdAt: Date;
}

const decoder = rowDecoder(usageTable.columns);

/** Quantos pedidos gratis a pessoa ja usou. */
async function freeUsedIn(tx: SqlExecutor, userId: string): Promise<number> {
  const row = await tx.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_usage WHERE user_id = ${userId} AND credential = 'free'`);
  return row?.n ?? 0;
}

/**
 * Grava o registro da execucao que nasce, na transacao de quem a cria. No gratis, sem vaga lanca `FreeLimitReachedError` e a
 * transacao inteira volta: o `BEGIN IMMEDIATE` serializa a contagem e a gravacao, tambem entre processos.
 */
export async function reserveUsageIn(tx: Tx, entry: { runId: string; userId: string; kind: string; usage: UsageReservation }, at: Date): Promise<void> {
  const { usage } = entry;
  if (usage.credential === "free") {
    const used = await freeUsedIn(tx, entry.userId);
    if (used >= usage.limit) throw new FreeLimitReachedError(used, usage.limit);
  }
  await tx.execute(
    usageTable.insert({
      runId: entry.runId,
      userId: entry.userId,
      kind: entry.kind,
      credential: usage.credential,
      provider: usage.provider ?? null,
      model: usage.model ?? null,
      steps: 0,
      createdAt: at,
    }),
  );
}

export class UsageRepository {
  constructor(private readonly context: StoreContext) {}

  /** O registro da execucao; a que nasceu sem pedido ao agente (ou antes do registro) nao tem. */
  async get(runId: string): Promise<UsageRecord | undefined> {
    return this.context.database.get(sql`SELECT ${usageTable.select()} FROM agent_usage WHERE run_id = ${runId}`, decoder);
  }

  async freeUsed(userId: string): Promise<number> {
    return freeUsedIn(this.context.database, userId);
  }

  /** Conta um passo do agente no pedido; `false` quando ele ja fez `max` (nada e contado). */
  async takeStep(runId: string, max: number): Promise<boolean> {
    const taken = await this.context.database.execute(
      sql`UPDATE agent_usage SET steps = steps + 1 WHERE run_id = ${runId} AND steps < ${max} RETURNING run_id`,
    );
    return taken.rows.length > 0;
  }
}
