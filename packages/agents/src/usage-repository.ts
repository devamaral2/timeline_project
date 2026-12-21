/**
 * O registro de uso e a reserva da vaga gratis (spec #436, ADR 0068). Todo pedido ao agente grava um registro, preso ao id
 * da execucao, na **mesma transacao** que a cria (`enqueueInTransaction`), antes de qualquer modelo ser chamado; o limite olha
 * so os `free` que nao foram devolvidos. Quem encerra a execucao chama `refundFreeSlotIn` na mesma transacao, e a
 * classificacao (`free-slot.ts`) diz se a vaga volta; quem passa a contar outro tipo de pedido (#491) so passa `usage` ao
 * enfileirar.
 */
import { rowDecoder, sql, type SqlExecutor, type Tx } from "@repo/sqlite";
import { FreeLimitReachedError } from "./errors";
import { freeSlotVerdict, type RunEnd } from "./free-slot";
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
  /** Quando a vaga gratis voltou; `null` no que ainda conta (e no que nunca foi gratis). */
  refundedAt: Date | null;
}

const decoder = rowDecoder(usageTable.columns);

/** Quantos pedidos gratis a pessoa ja usou: os devolvidos nao contam. */
async function freeUsedIn(tx: SqlExecutor, userId: string): Promise<number> {
  const row = await tx.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_usage WHERE user_id = ${userId} AND credential = 'free' AND refunded_at IS NULL`);
  return row?.n ?? 0;
}

/**
 * A recusa que `reserveUsageIn` lancaria, sem lancar: para quem registra a execucao recusada em vez de desfazer a
 * transacao (o disparo agendado). So vale dentro da transacao que a cria.
 */
export async function freeRefusalIn(tx: Tx, userId: string, usage: UsageReservation): Promise<FreeLimitReachedError | undefined> {
  if (usage.credential !== "free") return undefined;
  const used = await freeUsedIn(tx, userId);
  return used >= usage.limit ? new FreeLimitReachedError(used, usage.limit) : undefined;
}

/**
 * Grava o registro da execucao que nasce, na transacao de quem a cria. No gratis, sem vaga lanca `FreeLimitReachedError` e a
 * transacao inteira volta: o `BEGIN IMMEDIATE` serializa a contagem e a gravacao, tambem entre processos.
 */
export async function reserveUsageIn(tx: Tx, entry: { runId: string; userId: string; kind: string; usage: UsageReservation }, at: Date): Promise<void> {
  const { usage } = entry;
  const refusal = await freeRefusalIn(tx, entry.userId, usage);
  if (refusal) throw refusal;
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
      refundedAt: null,
    }),
  );
}

/**
 * A execucao acabou: se a classificacao mandar, a vaga gratis volta e o registro fica marcado. **Chame dentro da transacao
 * que grava o fim** (a queda no meio desfaz as duas coisas). Uma vez so: o registro ja marcado nao muda, e o que nao e
 * `free` nunca e marcado.
 */
export async function refundFreeSlotIn(tx: Tx, context: StoreContext, runId: string, end: RunEnd, at: Date): Promise<void> {
  const record = await tx.get<{ kind: string; steps: number }>(
    sql`SELECT kind, steps FROM agent_usage WHERE run_id = ${runId} AND credential = 'free' AND refunded_at IS NULL`,
  );
  if (!record) return;
  const verdict = freeSlotVerdict({ ...end, steps: record.steps });
  if (!verdict.refund) return;
  await tx.execute(sql`UPDATE agent_usage SET refunded_at = ${at} WHERE run_id = ${runId}`);
  if (verdict.unclassified !== undefined) {
    context.warn(`Vaga gratis devolvida por um motivo sem classificacao: execucao=${runId} tipo=${record.kind} motivo=${verdict.unclassified}`);
  }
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

  /**
   * Conta um passo do agente no pedido; `false` quando ele ja fez `max` ou a vaga dele ja voltou (nada e contado): o pedido
   * devolvido nao paga mais nenhuma chamada.
   */
  async takeStep(runId: string, max: number): Promise<boolean> {
    const taken = await this.context.database.execute(
      sql`UPDATE agent_usage SET steps = steps + 1 WHERE run_id = ${runId} AND steps < ${max} AND refunded_at IS NULL RETURNING run_id`,
    );
    return taken.rows.length > 0;
  }
}
