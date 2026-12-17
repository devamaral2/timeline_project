import { rowDecoder, type SqlExecutor, sql, type Tx } from "@repo/sqlite";
import type { JobFence } from "./records";
import type { StoreContext } from "./store-context";
import { composioToolkitGuidesTable, jobsTable, type ToolkitGuideStatus } from "./tables";

export type ToolkitGuideAccess = "read" | "write" | "send";

export interface ComposioToolkitGuideCapabilityRecord {
  group: string;
  access: ToolkitGuideAccess;
  accessNote?: string | null;
  items: string[];
}

export interface ComposioToolkitGuideExampleRecord {
  command: string | null;
  prompt: string;
}

export interface ComposioToolkitGuideContentRecord {
  overview: string;
  capabilities: ComposioToolkitGuideCapabilityRecord[];
  examples: ComposioToolkitGuideExampleRecord[];
  caveats: string[];
  officialMcpDocUrl: string;
}

export interface ComposioToolkitGuideRecord {
  toolkitSlug: string;
  status: ToolkitGuideStatus;
  guide: ComposioToolkitGuideContentRecord | null;
  toolCount: number | null;
  runId: string | null;
  error: string | null;
  generatedAt: string | null;
  updatedAt: Date;
}

export interface MarkToolkitGuideReadyInput {
  guide: ComposioToolkitGuideContentRecord;
  toolCount: number;
  generatedAt: string;
  runId?: string;
  /** O job que gerou: com ele, so grava se o lease ainda e dele (a tentativa que o perdeu nao publica). */
  fence?: JobFence;
}

export interface MarkToolkitGuideFailedInput {
  error: string;
  runId?: string;
  /** O job que gerou: com ele, so grava se o lease ainda e dele. */
  fence?: JobFence;
}

/**
 * O job ainda e de quem tem este fence: rodando, com lease valendo e o mesmo fencing token. Para publicar, tambem sem pedido
 * de cancelamento: um guia de uma execucao cancelada nao fica no ar.
 */
function holdsLease(fence: JobFence | undefined, at: Date, options: { notCancelled?: boolean } = {}) {
  if (fence === undefined) return sql`1 = 1`;
  const cancel = options.notCancelled ? sql` AND cancel_requested = 0` : sql.empty;
  return sql`EXISTS (SELECT 1 FROM agent_jobs WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken}
        AND status = 'running' AND lease_until > ${at}${cancel})`;
}

export interface MarkStaleGeneratingFailedInput {
  error: string;
  runId?: string | null;
}

/** Quantas atualizacoes do guia de um servico cabem na janela: o guia e compartilhado, entao o limite e do servico. */
export const TOOLKIT_GUIDE_REFRESH_LIMIT = 3;
/** A janela movel do limite de atualizacoes: uma semana. */
export const TOOLKIT_GUIDE_REFRESH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** O comeco do `dedupe_key` de toda atualizacao pedida do guia do servico (a primeira visita nao conta). */
export function toolkitGuideRefreshKeyPrefix(slug: string): string {
  return `toolkit-guide:${normalizeSlug(slug)}:refresh:`;
}

/** A atualizacao passou do limite da semana: `availableAt` diz quando a proxima cabe. */
export class ToolkitGuideRefreshLimitError extends Error {
  constructor(readonly availableAt: Date) {
    super(`Toolkit guide refresh limit reached; next refresh at ${availableAt.toISOString()}`);
    this.name = "ToolkitGuideRefreshLimitError";
  }
}

const createdAtCodec = rowDecoder({ createdAt: jobsTable.columns.createdAt });

/**
 * Quando a proxima atualizacao do guia cabe no limite; `null` quando cabe agora. Conta os jobs de atualizacao do servico
 * criados na janela (o `_` dos slugs e curinga do LIKE: a comparacao e pelo prefixo exato).
 */
export async function toolkitGuideRefreshAvailableAtIn(
  executor: SqlExecutor,
  slug: string,
  at: Date,
): Promise<Date | null> {
  const prefix = toolkitGuideRefreshKeyPrefix(slug);
  const since = new Date(at.getTime() - TOOLKIT_GUIDE_REFRESH_WINDOW_MS);
  const rows = await executor.all(
    sql`SELECT created_at AS "createdAt" FROM agent_jobs
        WHERE kind = 'toolkit-guide' AND substr(dedupe_key, 1, ${prefix.length}) = ${prefix} AND created_at > ${since}
        ORDER BY created_at DESC LIMIT ${TOOLKIT_GUIDE_REFRESH_LIMIT}`,
    createdAtCodec,
  );
  if (rows.length < TOOLKIT_GUIDE_REFRESH_LIMIT) return null;
  const oldest = rows[rows.length - 1].createdAt;
  return new Date(oldest.getTime() + TOOLKIT_GUIDE_REFRESH_WINDOW_MS);
}

const projection = composioToolkitGuidesTable.select();
const rowCodec = rowDecoder(composioToolkitGuidesTable.columns);

function normalizeSlug(slug: string): string {
  return slug.trim().toLowerCase();
}

function toRecord(row: ReturnType<typeof rowCodec.decode>): ComposioToolkitGuideRecord {
  return {
    toolkitSlug: row.toolkitSlug,
    status: row.status,
    guide: (row.guideJson as ComposioToolkitGuideContentRecord | null) ?? null,
    toolCount: row.toolCount,
    runId: row.runId,
    error: row.error,
    generatedAt: row.generatedAt,
    updatedAt: row.updatedAt,
  };
}

/** Le a linha atual do guia dentro de uma transacao aberta. */
export async function getToolkitGuideIn(tx: Tx, slug: string): Promise<ComposioToolkitGuideRecord | undefined> {
  const normalized = normalizeSlug(slug);
  if (!normalized) return undefined;
  const row = await tx.get(
    sql`SELECT ${projection} FROM composio_toolkit_guides WHERE toolkit_slug = ${normalized}`,
    rowCodec,
  );
  return row ? toRecord(row) : undefined;
}

/**
 * Cria ou reinicia a linha de geracao do guia dentro de uma transacao aberta (ex.: junto de `enqueueInTransaction`).
 * O guia anterior (JSON, contagem e data) fica na linha: a tela o mostra ate o novo ficar pronto.
 */
export async function upsertGeneratingGuideIn(
  tx: Tx,
  slug: string,
  runId: string,
  at: Date,
): Promise<ComposioToolkitGuideRecord> {
  const normalized = normalizeSlug(slug);
  await tx.execute(
    sql`INSERT INTO composio_toolkit_guides (
          toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
        ) VALUES (
          ${normalized}, 'generating', NULL, NULL, ${runId}, NULL, NULL, ${at}
        )
        ON CONFLICT(toolkit_slug) DO UPDATE SET
          status = 'generating',
          run_id = excluded.run_id,
          error = NULL,
          updated_at = excluded.updated_at`,
  );
  const row = await getToolkitGuideIn(tx, normalized);
  if (!row) throw new Error(`Toolkit guide ${normalized} vanished after upsert`);
  return row;
}

/** Registra a primeira geracao dentro de uma transacao aberta apenas se ainda nao existir linha para o servico. */
export async function insertFirstVisitGuideIn(
  tx: Tx,
  slug: string,
  runId: string,
  at: Date,
): Promise<ComposioToolkitGuideRecord> {
  const normalized = normalizeSlug(slug);
  await tx.execute(
    sql`INSERT INTO composio_toolkit_guides (
          toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
        ) VALUES (
          ${normalized}, 'generating', NULL, NULL, ${runId}, NULL, NULL, ${at}
        )
        ON CONFLICT(toolkit_slug) DO NOTHING`,
  );
  const row = await getToolkitGuideIn(tx, normalized);
  if (!row) throw new Error(`Toolkit guide ${normalized} vanished after insert`);
  return row;
}

/**
 * Cache compartilhado dos guias iniciais de servicos do Composio no `agents.db` (sem importar `pi` nem `@repo/contracts`).
 */
export class SqliteComposioToolkitGuideRepository {
  constructor(private readonly context: StoreContext) {}

  /** Quando a proxima atualizacao do guia do servico cabe no limite da semana; `null` quando cabe agora. */
  async refreshAvailableAt(slug: string): Promise<Date | null> {
    const { database, now } = this.context;
    return toolkitGuideRefreshAvailableAtIn(database, slug, now());
  }

  async get(slug: string): Promise<ComposioToolkitGuideRecord | undefined> {
    const normalized = normalizeSlug(slug);
    if (!normalized) return undefined;
    const row = await this.context.database.get(
      sql`SELECT ${projection} FROM composio_toolkit_guides WHERE toolkit_slug = ${normalized}`,
      rowCodec,
    );
    return row ? toRecord(row) : undefined;
  }

  /**
   * Marca ou reinicia a geracao do guia para `toolkit_slug` com o `runId` informado de forma atomica.
   */
  async beginGeneration(slug: string, runId: string): Promise<ComposioToolkitGuideRecord> {
    const { database, now } = this.context;
    return database.transaction((tx) => upsertGeneratingGuideIn(tx, slug, runId, now()));
  }

  /**
   * Registra a primeira geracao apenas se ainda nao houver linha para o servico (evita corrida entre visitas paralelas).
   */
  async beginFirstVisitGeneration(slug: string, runId: string): Promise<ComposioToolkitGuideRecord> {
    const { database, now } = this.context;
    return database.transaction((tx) => insertFirstVisitGuideIn(tx, slug, runId, now()));
  }

  /**
   * Salva o guia pronto. Quando `runId` e informado, evita que uma execucao antiga sobrescreva uma mais nova.
   */
  async markReady(slug: string, input: MarkToolkitGuideReadyInput): Promise<boolean> {
    const normalized = normalizeSlug(slug);
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const runId = input.runId ?? null;
      const result = await tx.execute(
        sql`INSERT INTO composio_toolkit_guides (
              toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
            ) VALUES (
              ${normalized}, 'ready', ${sql.json(input.guide)}, ${input.toolCount}, ${runId}, NULL, ${input.generatedAt}, ${at}
            )
            ON CONFLICT(toolkit_slug) DO UPDATE SET
              status = 'ready',
              guide_json = excluded.guide_json,
              tool_count = excluded.tool_count,
              run_id = coalesce(excluded.run_id, composio_toolkit_guides.run_id),
              error = NULL,
              generated_at = excluded.generated_at,
              updated_at = excluded.updated_at
            WHERE (${runId === null ? sql`1 = 1` : sql`composio_toolkit_guides.run_id IS NULL OR composio_toolkit_guides.run_id = ${runId}`})
              AND ${holdsLease(input.fence, at, { notCancelled: true })}
            RETURNING toolkit_slug AS "toolkitSlug"`,
      );
      return result.rows.length > 0;
    });
  }

  /**
   * Marca a geracao como falha para o servico nao ficar preso em `generating`. Um guia anterior continua na linha: a falha
   * e so da tentativa nova (o status nao volta a `ready`, para a retomada do worker nao confundir a run que falhou com a que
   * gerou o guia).
   */
  async markFailed(slug: string, input: MarkToolkitGuideFailedInput): Promise<boolean> {
    const normalized = normalizeSlug(slug);
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const runId = input.runId ?? null;
      const result = await tx.execute(
        sql`INSERT INTO composio_toolkit_guides (
              toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
            ) VALUES (
              ${normalized}, 'failed', NULL, NULL, ${runId}, ${input.error}, NULL, ${at}
            )
            ON CONFLICT(toolkit_slug) DO UPDATE SET
              status = 'failed',
              run_id = coalesce(excluded.run_id, composio_toolkit_guides.run_id),
              error = excluded.error,
              updated_at = excluded.updated_at
            WHERE (${runId === null ? sql`1 = 1` : sql`composio_toolkit_guides.run_id IS NULL OR composio_toolkit_guides.run_id = ${runId}`})
              AND ${holdsLease(input.fence, at)}
            RETURNING toolkit_slug AS "toolkitSlug"`,
      );
      return result.rows.length > 0;
    });
  }

  /**
   * Reconcilia uma linha presa em `generating` para `failed` somente se ela ainda estiver em `generating`
   * (com o mesmo `runId`), evitando sobrescrever um guia que acabou de ficar `ready` ou foi reiniciado.
   */
  async markFailedIfGenerating(slug: string, input: MarkStaleGeneratingFailedInput): Promise<boolean> {
    const normalized = normalizeSlug(slug);
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const runFilter =
        input.runId === undefined
          ? sql`1 = 1`
          : input.runId === null
            ? sql`run_id IS NULL`
            : sql`run_id = ${input.runId}`;
      const result = await tx.execute(
        sql`UPDATE composio_toolkit_guides
            SET status = 'failed',
                error = ${input.error},
                updated_at = ${at}
            WHERE toolkit_slug = ${normalized}
              AND status = 'generating'
              AND ${runFilter}
            RETURNING toolkit_slug AS "toolkitSlug"`,
      );
      return result.rows.length > 0;
    });
  }
}
