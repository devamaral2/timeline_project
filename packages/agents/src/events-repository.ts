import { sanitizeForRecord } from "@repo/sanitizer";
import { rowDecoder, sql, type SqlExecutor, type Tx } from "@repo/sqlite";
import { LeaseLostError } from "./errors";
import type { AgentRunEvent, JobFence, NewRunEvent } from "./records";
import type { CompactionTrigger } from "./loop-update";
import type { StoreContext } from "./store-context";
import { eventsInsertTable, eventsTable, runsTable } from "./tables";
import { agentOrigin, runOriginIn } from "./origin";

const projection = eventsTable.select();
const decoder = rowDecoder(eventsTable.columns);

/**
 * Confere, na transacao que grava, que o worker ainda e o dono do job da execucao: o numero do claim e o lease valido.
 * O worker atrasado, de um lease que expirou e foi dado a outro, e recusado aqui.
 */
export async function assertFence(tx: SqlExecutor, fence: JobFence, runId: string, now: Date): Promise<void> {
  const held = await tx.get(
    sql`SELECT 1 AS held FROM agent_jobs
      WHERE id = ${fence.jobId} AND run_id = ${runId} AND fencing_token = ${fence.fencingToken}
        AND status = 'running' AND lease_until > ${now}`,
  );
  if (!held) throw new LeaseLostError(fence.jobId);
}

/** Acrescenta ao log, na transacao de quem chama. Dentro de `BEGIN IMMEDIATE` o `max(seq)` nao muda entre ler e gravar. */
export async function appendInTransaction(
  tx: Tx,
  runId: string,
  entries: readonly NewRunEvent[],
  at: Date,
): Promise<AgentRunEvent[]> {
  if (entries.length === 0) return [];
  const last = await tx.get<{ seq: number }>(
    sql`SELECT coalesce(max(seq), 0) AS seq FROM agent_run_events WHERE run_id = ${runId}`,
  );
  const first = (last?.seq ?? 0) + 1;
  const rows = entries.map((entry, index) => ({
    runId,
    seq: first + index,
    type: entry.type,
    payload: entry.payload ?? null,
    createdAt: at,
  }));
  // Cada linha guarda a classe que a execucao tinha quando ela foi gravada (ADR 0082).
  const origin = agentOrigin(await runOriginIn(tx, runId));
  await tx.execute(eventsInsertTable.insert(rows.map((row) => ({ ...row, origin }))));
  return rows.map((row) => ({ ...row }));
}

type LoggedMessage = { role?: string; toolName?: string; productNotice?: boolean; content?: unknown; details?: unknown };

/** A retencao de uma execucao, na transacao de quem chama; devolve quantos resultados sairam. */
async function removeOutsideContentOfRun(tx: Tx, runId: string, purge: OutsideContentPurge, at: Date): Promise<number> {
  const rows = await tx.all(
    sql`SELECT seq AS "seq", type AS "type", payload AS "payload" FROM agent_run_events
      WHERE run_id = ${runId} AND type IN ('message', 'compaction') ORDER BY seq`,
    rowDecoder({ seq: eventsTable.columns.seq, type: eventsTable.columns.type, payload: eventsTable.columns.payload }),
  );
  const rewrite = (seq: number, payload: unknown) =>
    tx.execute(sql`UPDATE agent_run_events SET payload = ${sql.json(sanitizeForRecord(payload))} WHERE run_id = ${runId} AND seq = ${seq}`);
  let removed = 0;
  for (const row of rows) {
    if (row.type !== "message") continue;
    const payload = row.payload as { message?: LoggedMessage };
    const message = payload.message;
    // O aviso do sistema (`productNotice`) e texto nosso, nao conteudo de fora.
    if (message?.role !== "toolResult" || message.productNotice || !purge.fromOutside(message.toolName ?? "")) continue;
    const { details: _details, ...kept } = message;
    await rewrite(row.seq, { ...payload, message: { ...kept, content: [{ type: "text", text: purge.mark }] } });
    removed += 1;
  }
  if (removed > 0) {
    // O resumo da compactacao pode repetir o que saiu.
    for (const row of rows) {
      if (row.type === "compaction") await rewrite(row.seq, { ...(row.payload as object), summary: purge.mark });
    }
  }
  await tx.execute(sql`UPDATE agent_runs SET outside_content_removed_at = ${at} WHERE id = ${runId}`);
  return removed;
}

/** A linha `compaction` do log. */
export interface LoggedCompaction {
  seq: number;
  summary: string;
  firstKeptSeq: number;
  tokensBefore: number;
  tokensAfter: number;
  trigger: CompactionTrigger;
}

/** O que a retencao tira do registro (`removeOutsideContent`). */
export interface OutsideContentPurge {
  /** Execucoes encerradas antes disto. */
  finishedBefore: Date;
  /** A ferramenta trouxe conteudo de fora: o resultado dela sai. */
  fromOutside: (toolName: string) => boolean;
  /** O texto que fica no lugar. */
  mark: string;
  /** Quantas execucoes por chamada. */
  limit: number;
}

export interface ReadEventsOptions {
  /** O cursor: so o que tem `seq` maior. */
  afterSeq?: number;
  limit?: number;
  /** Quando dado, so devolve o log de uma execucao deste usuario. */
  userId?: string;
}

export class RunEventsRepository {
  constructor(private readonly context: StoreContext) {}

  /**
   * Acrescenta linhas ao log, em ordem, numa transacao so. Com `fence`, o worker precisa ainda ser o dono do job
   * (`LeaseLostError` se nao for) e nada e gravado.
   */
  async append(runId: string, entries: readonly NewRunEvent[], fence?: JobFence): Promise<AgentRunEvent[]> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      if (fence) await assertFence(tx, fence, runId, at);
      return appendInTransaction(tx, runId, entries, at);
    });
  }

  /**
   * Troca pela marca o que as ferramentas trouxeram de fora nas execucoes encerradas ha tempo (spec #534), ate `limit` por
   * chamada e uma transacao por execucao. A linha fica, com a chamada, o nome e o erro; o conteudo e os `details` saem, e o
   * resumo de compactacao de uma execucao que tinha conteudo de fora tambem. As mensagens da conversa e o gasto nao mudam. A
   * aberta, inclusive a `awaiting_user`, nao e tocada: a retomada le a transcricao. Cada execucao passa uma vez so.
   */
  async removeOutsideContent(purge: OutsideContentPurge): Promise<{ runs: number; results: number }> {
    const { database, now } = this.context;
    const due = await database.all(
      sql`SELECT id AS "id" FROM agent_runs
        WHERE outside_content_removed_at IS NULL AND status IN ('succeeded', 'failed', 'cancelled') AND finished_at < ${purge.finishedBefore}
        ORDER BY finished_at LIMIT ${purge.limit}`,
      rowDecoder({ id: runsTable.columns.id }),
    );
    let results = 0;
    for (const { id } of due) {
      results += await database.transaction((tx) => removeOutsideContentOfRun(tx, id, purge, now()));
    }
    return { runs: due.length, results };
  }

  /**
   * A transcricao que a execucao gravou, em ordem: as mensagens do pi (sistema, usuario, assistente, resultado de
   * ferramenta) das linhas de tipo `message`. E o que uma nova tentativa le para retomar de onde parou.
   */
  async transcript(runId: string): Promise<unknown[]> {
    const rows = await this.context.database.all(
      sql`SELECT payload AS "payload" FROM agent_run_events WHERE run_id = ${runId} AND type = 'message' ORDER BY seq`,
      rowDecoder({ payload: eventsTable.columns.payload }),
    );
    return rows.map((row) => (row.payload as { message: unknown }).message);
  }

  /**
   * A ultima compactacao que a execucao gravou: o resumo e a posicao (na transcricao) da primeira mensagem que ficou fora dele.
   * A retomada monta o contexto do modelo a partir dela.
   */
  async lastCompaction(runId: string): Promise<LoggedCompaction | undefined> {
    const row = await this.context.database.get(
      sql`SELECT payload AS "payload" FROM agent_run_events WHERE run_id = ${runId} AND type = 'compaction' ORDER BY seq DESC LIMIT 1`,
      rowDecoder({ payload: eventsTable.columns.payload }),
    );
    return row ? (row.payload as LoggedCompaction) : undefined;
  }

  async read(runId: string, options: ReadEventsOptions = {}): Promise<AgentRunEvent[]> {
    const owner =
      options.userId === undefined
        ? sql.empty
        : sql` AND EXISTS (SELECT 1 FROM agent_runs WHERE id = ${runId} AND user_id = ${options.userId})`;
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_run_events
        WHERE run_id = ${runId} AND seq > ${options.afterSeq ?? 0}${owner}
        ORDER BY seq LIMIT ${options.limit ?? 500}`,
      decoder,
    );
  }
}
