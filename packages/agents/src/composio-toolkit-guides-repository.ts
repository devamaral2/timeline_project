import { rowDecoder, sql } from "@repo/sqlite";
import type { StoreContext } from "./store-context";
import { composioToolkitGuidesTable, type ToolkitGuideStatus } from "./tables";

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
}

export interface MarkToolkitGuideFailedInput {
  error: string;
  runId?: string;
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

/**
 * Cache compartilhado dos guias iniciais de servicos do Composio no `agents.db` (sem importar `pi` nem `@repo/contracts`).
 */
export class SqliteComposioToolkitGuideRepository {
  constructor(private readonly context: StoreContext) {}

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
    const normalized = normalizeSlug(slug);
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      await tx.execute(
        sql`INSERT INTO composio_toolkit_guides (
              toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
            ) VALUES (
              ${normalized}, 'generating', NULL, NULL, ${runId}, NULL, NULL, ${at}
            )
            ON CONFLICT(toolkit_slug) DO UPDATE SET
              status = 'generating',
              guide_json = NULL,
              tool_count = NULL,
              run_id = excluded.run_id,
              error = NULL,
              generated_at = NULL,
              updated_at = excluded.updated_at`,
      );
      const row = await tx.get(
        sql`SELECT ${projection} FROM composio_toolkit_guides WHERE toolkit_slug = ${normalized}`,
        rowCodec,
      );
      if (!row) throw new Error(`Toolkit guide ${normalized} vanished after upsert`);
      return toRecord(row);
    });
  }

  /**
   * Registra a primeira geracao apenas se ainda nao houver linha para o servico (evita corrida entre visitas paralelas).
   */
  async beginFirstVisitGeneration(slug: string, runId: string): Promise<ComposioToolkitGuideRecord> {
    const normalized = normalizeSlug(slug);
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      await tx.execute(
        sql`INSERT INTO composio_toolkit_guides (
              toolkit_slug, status, guide_json, tool_count, run_id, error, generated_at, updated_at
            ) VALUES (
              ${normalized}, 'generating', NULL, NULL, ${runId}, NULL, NULL, ${at}
            )
            ON CONFLICT(toolkit_slug) DO NOTHING`,
      );
      const row = await tx.get(
        sql`SELECT ${projection} FROM composio_toolkit_guides WHERE toolkit_slug = ${normalized}`,
        rowCodec,
      );
      if (!row) throw new Error(`Toolkit guide ${normalized} vanished after insert`);
      return toRecord(row);
    });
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
            WHERE ${runId === null ? sql`1 = 1` : sql`composio_toolkit_guides.run_id IS NULL OR composio_toolkit_guides.run_id = ${runId}`}
            RETURNING toolkit_slug AS "toolkitSlug"`,
      );
      return result.rows.length > 0;
    });
  }

  /**
   * Marca a geracao como falha para o servico nao ficar preso em `generating`.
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
              guide_json = NULL,
              tool_count = NULL,
              run_id = coalesce(excluded.run_id, composio_toolkit_guides.run_id),
              error = excluded.error,
              generated_at = NULL,
              updated_at = excluded.updated_at
            WHERE ${runId === null ? sql`1 = 1` : sql`composio_toolkit_guides.run_id IS NULL OR composio_toolkit_guides.run_id = ${runId}`}
            RETURNING toolkit_slug AS "toolkitSlug"`,
      );
      return result.rows.length > 0;
    });
  }
}
