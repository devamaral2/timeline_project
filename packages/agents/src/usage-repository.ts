/**
 * O registro de uso e a reserva da vaga gratis (spec #436, ADR 0068). Todo pedido ao agente grava um registro, preso ao id
 * da execucao, na **mesma transacao** que a cria (`enqueueInTransaction`), antes de qualquer modelo ser chamado; o limite olha
 * so os `free` que nao foram devolvidos. Quem encerra a execucao chama `refundFreeSlotIn` na mesma transacao, e a
 * classificacao (`free-slot.ts`) diz se a vaga volta; quem passa a contar outro tipo de pedido (#491) so passa `usage` ao
 * enfileirar.
 */
import { rowDecoder, sql, type SqlExecutor, type Tx } from "@repo/sqlite";
import { FreeLimitReachedError } from "./errors";
import { freeSlotVerdict, type RunEnd, transcriptionSlotVerdict } from "./free-slot";
import type { StoreContext } from "./store-context";
import { type UsageCredential, usageTable } from "./tables";
import { TRANSCRIPTION_FORMAT_RUN_KIND, TRANSCRIPTION_RUN_KIND } from "./transcription-run";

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
  /** `false`: o gratis o atende sem gastar vaga (a mensagem que virou transcricao, o calculo de um alimento). */
  counted: boolean;
  /** A mensagem (so o link) que esta transcricao cobre: ao devolver a vaga, ela volta a contar. */
  covers: string | null;
}

/** O registro que o app paga sem gastar vaga (ver `UsageRepository.cover`). */
export interface CoveredUsage {
  runId: string;
  userId: string;
  kind: string;
  provider: string;
  model: string;
  /** De quem e o pedido que o cobre: o gratis (padrao) ou o administrador (#492). */
  credential?: "free" | "admin";
}

const decoder = rowDecoder(usageTable.columns);

/** Quantos pedidos gratis a pessoa ja usou: os devolvidos e os que nao gastam vaga nao contam. */
async function freeUsedIn(tx: SqlExecutor, userId: string): Promise<number> {
  const row = await tx.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_usage WHERE user_id = ${userId} AND credential = 'free' AND refunded_at IS NULL AND counted = 1`);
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
export async function reserveUsageIn(
  tx: Tx,
  entry: { runId: string; userId: string; kind: string; usage: UsageReservation; covers?: string | undefined },
  at: Date,
): Promise<void> {
  const { usage } = entry;
  // O mesmo pedido em outra execucao (a mensagem que e so o link): quem conta passa a ser esta. A mensagem que ainda conta
  // (nao devolvida) e a coberta; se esta devolver a vaga, ela volta a contar (`recountCoveredIn`).
  let covered: string | undefined;
  if (entry.covers !== undefined && usage.credential === "free") {
    const row = await tx.get<{ runId: string }>(
      sql`UPDATE agent_usage SET counted = 0 WHERE run_id = ${entry.covers} AND user_id = ${entry.userId} AND credential = 'free' AND refunded_at IS NULL RETURNING run_id AS "runId"`,
    );
    covered = row?.runId;
  }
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
      counted: true,
      covers: covered ?? null,
    }),
  );
}

/**
 * A mensagem que a transcricao cobria volta a contar: o turno dela rodou na chave do app e a vaga que o cobria foi devolvida. So
 * se o turno dela nao foi ele mesmo devolvido (`refunded_at`) e nenhuma outra transcricao do mesmo link ainda conta. Nunca passa
 * do total: a vaga que a transcricao devolve e a que a mensagem tinha antes de cede-la.
 */
async function recountCoveredIn(tx: Tx, messageRunId: string): Promise<void> {
  await tx.execute(
    sql`UPDATE agent_usage SET counted = 1
      WHERE run_id = ${messageRunId} AND credential = 'free' AND counted = 0 AND refunded_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM agent_usage t WHERE t.covers = agent_usage.run_id AND t.counted = 1 AND t.refunded_at IS NULL)`,
  );
}

/**
 * A execucao acabou: se a classificacao mandar, a vaga gratis volta e o registro fica marcado. **Chame dentro da transacao
 * que grava o fim** (a queda no meio desfaz as duas coisas). Uma vez so: o registro ja marcado nao muda, e o que nao e
 * `free` ou nao conta nunca e marcado.
 *
 * A transcricao so gasta a vaga com o documento pronto: o registro e o do pedido (`transcription`), e tanto o fim dele quanto
 * o da formatacao (`transcription-format`, que nao tem registro proprio) que nao seja concluida o devolvem, **menos o
 * cancelamento depois de o modelo do app ser chamado** (`transcriptionSlotVerdict`): a formatacao grava o passo no registro da
 * transcricao antes de cada chamada, e com passo gravado a vaga fica gasta. Ao devolver, a mensagem que ela cobria (so o
 * link) volta a contar; ao gastar, ela segue coberta, sem contar de novo.
 *
 * A mensagem coberta (`counted = 0` por uma transcricao) tambem e classificada ao acabar, em qualquer ordem: o turno devolvido
 * fica marcado e a transcricao devolvida depois nao a faz contar de novo.
 */
export async function refundFreeSlotIn(tx: Tx, context: StoreContext, runId: string, end: RunEnd, at: Date): Promise<void> {
  const record = await tx.get<{ runId: string; kind: string; steps: number; covers: string | null }>(
    sql`SELECT run_id AS "runId", kind, steps, covers FROM agent_usage
      WHERE credential = 'free' AND refunded_at IS NULL
        AND (counted = 1 OR EXISTS (SELECT 1 FROM agent_usage t WHERE t.covers = agent_usage.run_id))
        AND run_id = coalesce(
        (SELECT json_extract(payload, '$.transcriptionRunId') FROM agent_runs WHERE id = ${runId} AND kind = ${TRANSCRIPTION_FORMAT_RUN_KIND}),
        ${runId}
      )`,
  );
  if (!record) return;
  const verdict = (record.kind === TRANSCRIPTION_RUN_KIND ? transcriptionSlotVerdict : freeSlotVerdict)({ ...end, steps: record.steps });
  if (!verdict.refund) return;
  await tx.execute(sql`UPDATE agent_usage SET refunded_at = ${at} WHERE run_id = ${record.runId}`);
  if (record.covers !== null) await recountCoveredIn(tx, record.covers);
  if ("unclassified" in verdict && verdict.unclassified !== undefined) {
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
   * Registra como `free`, sem gastar vaga, a execucao que o gratis atende por outro motivo que um pedido dela: o calculo de um
   * alimento. A que ja tem registro fica com o dela.
   */
  async cover({ runId, userId, kind, provider, model, credential = "free" }: CoveredUsage): Promise<void> {
    await this.context.database.execute(
      sql`INSERT INTO agent_usage (run_id, user_id, kind, credential, provider, model, steps, created_at, counted)
        VALUES (${runId}, ${userId}, ${kind}, ${credential}, ${provider}, ${model}, 0, ${this.context.now()}, 0)
        ON CONFLICT (run_id) DO NOTHING`,
    );
  }

  /**
   * O pedido passa a ser respondido por outro modelo, com a credencial da pessoa (o do agente, spec #509): o registro diz o
   * que respondeu, e a vaga gratis que ele tinha volta a ficar livre. Numa instrucao so, que so libera vaga, nunca toma; a
   * execucao que nasceu sem registro segue sem.
   */
  async answeredWithOwnKey(runId: string, { provider, model }: { provider: string; model: string }): Promise<void> {
    await this.context.database.execute(sql`UPDATE agent_usage SET credential = 'own', provider = ${provider}, model = ${model} WHERE run_id = ${runId}`);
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
