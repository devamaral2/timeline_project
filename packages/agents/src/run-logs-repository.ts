import { rowDecoder, sql, type Tx } from "@repo/sqlite";
import type { LogChunk } from "./records";
import type { StoreContext } from "./store-context";
import { logChunksTable, logStreamsTable } from "./tables";

const streamRow = rowDecoder({
  received: logStreamsTable.columns.received,
  truncated: logStreamsTable.columns.truncated,
  removedAt: logStreamsTable.columns.removedAt,
});
const chunkRow = rowDecoder({
  offset: logChunksTable.columns.diskOffset,
  bytes: logChunksTable.columns.diskBytes,
  text: logChunksTable.columns.text,
  receivedAt: logChunksTable.columns.receivedAt,
});
const sizeRow = rowDecoder({ offset: logChunksTable.columns.diskOffset, bytes: logChunksTable.columns.textBytes });

export interface AppendLogChunk {
  userId: string;
  runId: string;
  /** A chave do fluxo de bytes (o id da etapa do deploy). */
  stream: string;
  /** O deslocamento DO ARQUIVO de origem em que o pedaco comeca: so se anexa no que a API ja recebeu. */
  offset: number;
  /** Quantos bytes do arquivo o pedaco cobre (o texto guardado pode ser menor, ja tratado). */
  bytes: number;
  text: string;
  receivedAt?: Date;
}

export type AppendLogResult =
  /** Gravado; `size` e o tamanho recebido depois dele. */
  | { outcome: "appended"; size: number }
  /** O pedaco comeca antes do que ja se tem: repetido, ignorado. */
  | { outcome: "duplicate"; size: number }
  /** O pedaco comeca depois do que se tem: falta um trecho. Nada e guardado. */
  | { outcome: "gap"; size: number }
  /** A execucao nao existe ou e de outro usuario. */
  | { outcome: "unknown"; size: 0 }
  /** A retencao ja apagou o texto desta execucao: texto novo ficaria guardado e legivel. */
  | { outcome: "removed"; size: number };

export interface ReadLogOptions {
  runId: string;
  stream: string;
  /** Devolve os pedacos que comecam neste deslocamento ou depois. */
  offset?: number;
  /** Quando dado, so le o log de uma execucao deste usuario. */
  userId?: string;
}

export interface LogRead {
  chunks: LogChunk[];
  /** De onde o leitor continua: o tamanho recebido lido. Nenhum pedaco chega duas vezes. */
  nextOffset: number;
  /** O teto apagou pedacos do meio. */
  truncated: boolean;
  /** A retencao apagou o texto (havia texto). */
  removed: boolean;
}

/** O texto do SQLite nao guarda o NUL, e o deslocamento conta o arquivo: tirar o NUL nao o desloca. */
const storable = (text: string): string => text.replaceAll("\u0000", "");

/**
 * O log por fluxo de bytes de uma execucao (o log das etapas do deploy, ADR 0031): pedacos por deslocamento do arquivo,
 * repetido ignorado, buraco recusado, tetos que apagam o meio e a retencao que apaga o texto e guarda o tamanho. Nao e
 * o log de atualizacoes da execucao (`AgentsStore.log`), que so cresce e se le por cursor.
 */
export class RunLogsRepository {
  constructor(private readonly context: StoreContext) {}

  async append(input: AppendLogChunk): Promise<AppendLogResult> {
    const { database, now, logCaps } = this.context;
    return database.transaction(async (tx) => {
      const run = await tx.get<{ finished: number }>(
        sql`SELECT status NOT IN ('queued', 'running') AS finished FROM agent_runs WHERE id = ${input.runId} AND user_id = ${input.userId}`,
      );
      if (!run) return { outcome: "unknown", size: 0 };
      const header = await tx.get(
        sql`SELECT received, truncated, removed_at AS "removedAt" FROM agent_run_logs WHERE run_id = ${input.runId} AND stream = ${input.stream}`,
        streamRow,
      );
      const received = header?.received ?? 0;
      const purged = await tx.get<{ purged: number }>(
        sql`SELECT EXISTS (SELECT 1 FROM agent_run_logs WHERE run_id = ${input.runId} AND removed_at IS NOT NULL) AS purged`,
      );
      if (purged?.purged) return { outcome: "removed", size: received };
      if (input.offset < received) return { outcome: "duplicate", size: received };
      if (input.offset > received) return { outcome: "gap", size: received };

      const at = now();
      const text = storable(input.text);
      const size = received + input.bytes;
      if (!header) {
        await tx.execute(logStreamsTable.insert({ runId: input.runId, stream: input.stream, received: 0, createdAt: at, updatedAt: at }));
      }
      await tx.execute(
        logChunksTable.insert({
          runId: input.runId,
          stream: input.stream,
          diskOffset: input.offset,
          diskBytes: input.bytes,
          text,
          textBytes: Buffer.byteLength(text, "utf8"),
          receivedAt: input.receivedAt ?? at,
        }),
      );
      await tx.execute(
        sql`UPDATE agent_run_logs SET received = ${size}, updated_at = ${at} WHERE run_id = ${input.runId} AND stream = ${input.stream}`,
      );
      await this.trim(tx, input.runId, input.stream, logCaps);
      // O pedaco de log tambem e sinal de vida da execucao aberta; a encerrada fica como esta.
      if (!run.finished) await tx.execute(sql`UPDATE agent_runs SET updated_at = ${at} WHERE id = ${input.runId}`);
      return { outcome: "appended", size };
    });
  }

  /**
   * Os tetos: o fluxo guarda ate `streamBytes`, e a execucao ate `runBytes` somando os fluxos (cada fluxo guarda ao
   * menos `floorBytes`, para nao ficar sem comeco e fim). Passando, o comeco (os primeiros pedacos, ate `headBytes`) fica,
   * o ultimo pedaco fica, e se apagam os mais antigos do meio.
   */
  private async trim(tx: Tx, runId: string, stream: string, caps: StoreContext["logCaps"]): Promise<void> {
    const others = await this.storedBytes(tx, sql`run_id = ${runId} AND stream <> ${stream}`);
    const allowance = Math.min(caps.streamBytes, Math.max(caps.floorBytes, caps.runBytes - others));
    const stored = await this.storedBytes(tx, sql`run_id = ${runId} AND stream = ${stream}`);
    if (stored <= allowance) return;
    const chunks = await tx.all(
      sql`SELECT disk_offset AS "offset", text_bytes AS bytes FROM agent_run_log_chunks
        WHERE run_id = ${runId} AND stream = ${stream} ORDER BY disk_offset`,
      sizeRow,
    );
    let head = 0;
    let headSum = 0;
    while (head < chunks.length && (head === 0 || headSum + (chunks[head]?.bytes ?? 0) <= caps.headBytes)) {
      headSum += chunks[head]?.bytes ?? 0;
      head++;
    }
    let total = stored;
    const dropped: number[] = [];
    for (let index = head; index < chunks.length - 1 && total > allowance; index++) {
      const chunk = chunks[index];
      if (!chunk) continue;
      total -= chunk.bytes;
      dropped.push(chunk.offset);
    }
    if (dropped.length === 0) return;
    await tx.execute(
      sql`DELETE FROM agent_run_log_chunks WHERE run_id = ${runId} AND stream = ${stream} AND disk_offset IN ${sql.in(dropped)}`,
    );
    await tx.execute(sql`UPDATE agent_run_logs SET truncated = 1 WHERE run_id = ${runId} AND stream = ${stream}`);
  }

  private async storedBytes(tx: Tx, where: ReturnType<typeof sql>): Promise<number> {
    const row = await tx.get<{ total: number }>(
      sql`SELECT coalesce(sum(text_bytes), 0) AS total FROM agent_run_log_chunks WHERE ${where}`,
    );
    return row?.total ?? 0;
  }

  /**
   * Le o fluxo a partir de `offset`. O leitor nao e o escritor: um anexo pode cair entre a leitura do tamanho e a dos
   * pedacos, entao so entram os pedacos que comecam antes do tamanho lido (`nextOffset` e de fato onde continuar).
   * `undefined`: a execucao nao existe ou e de outro usuario.
   */
  async read(options: ReadLogOptions): Promise<LogRead | undefined> {
    const { database } = this.context;
    const owner = options.userId === undefined ? sql.empty : sql` AND user_id = ${options.userId}`;
    const run = await database.get(sql`SELECT 1 AS found FROM agent_runs WHERE id = ${options.runId}${owner}`);
    if (!run) return undefined;
    const header = await database.get(
      sql`SELECT received, truncated, removed_at AS "removedAt" FROM agent_run_logs WHERE run_id = ${options.runId} AND stream = ${options.stream}`,
      streamRow,
    );
    const received = header?.received ?? 0;
    const chunks = await database.all(
      sql`SELECT disk_offset AS "offset", disk_bytes AS bytes, text, received_at AS "receivedAt" FROM agent_run_log_chunks
        WHERE run_id = ${options.runId} AND stream = ${options.stream}
          AND disk_offset >= ${options.offset ?? 0} AND disk_offset < ${received}
        ORDER BY disk_offset`,
      chunkRow,
    );
    return {
      chunks,
      nextOffset: received,
      truncated: header?.truncated ?? false,
      removed: header?.removedAt != null && received > 0,
    };
  }

  /** Quanto cada fluxo da execucao ja recebeu (o que o instantaneo final espera do log). */
  async sizes(runId: string): Promise<Record<string, number>> {
    const rows = await this.context.database.all<{ stream: string; received: number }>(
      sql`SELECT stream, received FROM agent_run_logs WHERE run_id = ${runId} ORDER BY stream`,
    );
    return Object.fromEntries(rows.map((row) => [row.stream, row.received]));
  }

  /** A retencao: apaga o texto de todos os fluxos da execucao e guarda o tamanho recebido. Devolve quantos fluxos tinham texto. */
  async purge(runId: string): Promise<number> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const marked = await tx.execute(
        sql`UPDATE agent_run_logs SET removed_at = ${at}, updated_at = ${at}
          WHERE run_id = ${runId} AND removed_at IS NULL AND received > 0`,
      );
      await tx.execute(sql`DELETE FROM agent_run_log_chunks WHERE run_id = ${runId}`);
      return marked.rowCount;
    });
  }

  /** A retencao em lote: o texto das execucoes encerradas ate `cutoff`. Devolve os ids das execucoes tocadas. */
  async purgeFinishedBefore(cutoff: Date): Promise<string[]> {
    const runs = await this.context.database.all<{ runId: string }>(
      sql`SELECT DISTINCT l.run_id AS "runId" FROM agent_run_logs l JOIN agent_runs r ON r.id = l.run_id
        WHERE r.finished_at IS NOT NULL AND r.finished_at <= ${cutoff} AND l.removed_at IS NULL AND l.received > 0
        ORDER BY l.run_id`,
    );
    for (const { runId } of runs) await this.purge(runId);
    return runs.map((run) => run.runId);
  }
}
