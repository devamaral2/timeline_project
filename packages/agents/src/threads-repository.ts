import { c, rowDecoder, sql, type SqlExecutor, type SqlFragment } from "@repo/sqlite";
import type { AgentRun, AgentThread, ThreadSummary } from "./records";
import { runsTable, type ThreadKind, type ThreadSituation, threadsTable } from "./tables";
import type { StoreContext } from "./store-context";

const projection = threadsTable.select();
const decoder = rowDecoder(threadsTable.columns);
const runDecoder = rowDecoder(runsTable.columns);

export const DEFAULT_THREAD_LIST_LIMIT = 30;
export const MAX_THREAD_LIST_LIMIT = 100;
const TITLE_CHARS = 80;

/** O titulo de uma thread avulsa: o pedido da execucao (o primeiro texto que o payload traz), o titulo que ela guardou ou o tipo. */
export function titleOfRun(payload: unknown, meta: Record<string, unknown> | undefined, kind: string): string {
  const fields = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const candidates = [fields.prompt, fields.text, fields.request, fields.transcript, meta?.title];
  const text = candidates.find((value): value is string => typeof value === "string" && value.trim() !== "");
  const line = (text ?? kind).trim().replace(/\s+/g, " ");
  return line.slice(0, TITLE_CHARS);
}

export interface NewThreadRow {
  id: string;
  userId: string;
  kind: ThreadKind;
  title?: string | null;
  projectId?: string | null;
  situation?: ThreadSituation | null;
  routineAgentId?: string | null;
  at: Date;
}

/** Insere a linha da thread na transacao de quem chama (a execucao avulsa, a conversa e a rotina compartilham). */
export async function insertThreadIn(tx: SqlExecutor, row: NewThreadRow): Promise<void> {
  await tx.execute(
    threadsTable.insert({
      id: row.id,
      userId: row.userId,
      kind: row.kind,
      title: row.title ?? null,
      projectId: row.projectId ?? null,
      situation: row.situation ?? null,
      routineAgentId: row.routineAgentId ?? null,
      createdAt: row.at,
      updatedAt: row.at,
    }),
  );
}

export interface ThreadListFilter {
  /** Uma situacao, ou `none` para so as threads comuns (sem situacao). Sem o campo, todas. */
  situation?: ThreadSituation | "none";
  projectId?: string;
  limit?: number;
  /** O `nextCursor` da pagina anterior. */
  cursor?: string;
}

export interface ThreadPage {
  items: ThreadSummary[];
  /** Nulo: nao ha mais paginas. */
  nextCursor: string | null;
}

const summaryDecoder = rowDecoder({ lastActivityAt: c.text, runCount: c.integer, lastRunId: c.text.nullable() });

function encodeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify([at, id])).toString("base64url");
}

function decodeCursor(cursor: string): { at: string; id: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Array.isArray(parsed) && typeof parsed[0] === "string" && typeof parsed[1] === "string") return { at: parsed[0], id: parsed[1] };
  } catch {
    // Cursor que nao e nosso: a lista recomeca do inicio.
  }
  return undefined;
}

/** Os instantes do banco sao texto ISO com milissegundos, o mesmo formato com que o store os grava. */
const iso = (date: Date): string => date.toISOString();

export class ThreadsRepository {
  constructor(private readonly context: StoreContext) {}

  /** A thread do usuario; a de outro usuario nao existe para quem pergunta. */
  async get(id: string, userId: string): Promise<AgentThread | undefined> {
    return this.context.database.get(sql`SELECT ${projection} FROM agent_threads WHERE id = ${id} AND user_id = ${userId}`, decoder);
  }

  /** A thread e a ultima execucao dela, ou `undefined` (nao existe ou e de outro usuario). */
  async summary(id: string, userId: string): Promise<ThreadSummary | undefined> {
    const thread = await this.get(id, userId);
    return thread ? (await this.summaries([thread]))[0] : undefined;
  }

  /**
   * As threads do usuario, da de atividade mais recente para a mais antiga (a atividade e a da thread ou de qualquer execucao
   * dela), `limit` por pagina (100 no maximo) e o cursor da pagina seguinte. Sem situacao pedida, todas.
   */
  async list(userId: string, filter: ThreadListFilter = {}): Promise<ThreadPage> {
    const limit = Math.min(Math.max(1, filter.limit ?? DEFAULT_THREAD_LIST_LIMIT), MAX_THREAD_LIST_LIMIT);
    const where: SqlFragment[] = [sql`t.user_id = ${userId}`];
    if (filter.situation === "none") where.push(sql`t.situation IS NULL`);
    else if (filter.situation !== undefined) where.push(sql`t.situation = ${filter.situation}`);
    if (filter.projectId !== undefined) where.push(sql`t.project_id = ${filter.projectId}`);
    const cursor = filter.cursor === undefined ? undefined : decodeCursor(filter.cursor);
    const activity = sql`COALESCE((SELECT MAX(r.updated_at) FROM agent_runs r WHERE r.thread_id = t.id), t.updated_at)`;
    const after = cursor ? sql` AND (${activity} < ${cursor.at} OR (${activity} = ${cursor.at} AND t.id < ${cursor.id}))` : sql.empty;
    const rows = await this.context.database.all(
      sql`SELECT ${threadsTable.select("t")} FROM agent_threads t
        WHERE ${sql.join(where, " AND ")}${after}
        ORDER BY ${activity} DESC, t.id DESC LIMIT ${limit + 1}`,
      decoder,
    );
    const page = rows.slice(0, limit);
    const items = await this.summaries(page);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeCursor(iso(last.lastActivityAt), last.thread.id) : null };
  }

  /** Muda a situacao (nulo a limpa). `undefined`: a thread nao existe ou e de outro usuario. */
  async setSituation(id: string, situation: ThreadSituation | null, userId: string): Promise<AgentThread | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      await tx.execute(sql`UPDATE agent_threads SET situation = ${situation}, updated_at = ${now()} WHERE id = ${id} AND user_id = ${userId}`);
      return tx.get(sql`SELECT ${projection} FROM agent_threads WHERE id = ${id} AND user_id = ${userId}`, decoder);
    });
  }

  /**
   * Dá projeto a thread antiga que nao tinha (a API resolve o padrao ao ler) e as execucoes dela que tambem nao tinham. Nao troca
   * o projeto de quem ja tem um. `undefined`: nao existe ou e de outro usuario.
   */
  async assignProject(id: string, projectId: string, userId: string): Promise<AgentThread | undefined> {
    return this.context.database.transaction(async (tx) => {
      await tx.execute(sql`UPDATE agent_threads SET project_id = ${projectId} WHERE id = ${id} AND user_id = ${userId} AND project_id IS NULL`);
      await tx.execute(
        sql`UPDATE agent_runs SET project_id = ${projectId} WHERE thread_id = ${id} AND user_id = ${userId} AND project_id IS NULL`,
      );
      return tx.get(sql`SELECT ${projection} FROM agent_threads WHERE id = ${id} AND user_id = ${userId}`, decoder);
    });
  }

  /** Troca o projeto da thread e das execucoes dela. `undefined`: nao existe ou e de outro usuario. */
  async moveToProject(id: string, projectId: string, userId: string): Promise<AgentThread | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      await tx.execute(sql`UPDATE agent_threads SET project_id = ${projectId}, updated_at = ${now()} WHERE id = ${id} AND user_id = ${userId}`);
      await tx.execute(sql`UPDATE agent_runs SET project_id = ${projectId} WHERE thread_id = ${id} AND user_id = ${userId}`);
      return tx.get(sql`SELECT ${projection} FROM agent_threads WHERE id = ${id} AND user_id = ${userId}`, decoder);
    });
  }

  private async summaries(threads: readonly AgentThread[]): Promise<ThreadSummary[]> {
    const { database } = this.context;
    const out: ThreadSummary[] = [];
    for (const thread of threads) {
      const row = await database.get(
        sql`SELECT
            COALESCE((SELECT MAX(updated_at) FROM agent_runs WHERE thread_id = ${thread.id}), ${iso(thread.updatedAt)}) AS "lastActivityAt",
            (SELECT COUNT(*) FROM agent_runs WHERE thread_id = ${thread.id}) AS "runCount",
            (SELECT id FROM agent_runs WHERE thread_id = ${thread.id} ORDER BY created_at DESC, id DESC LIMIT 1) AS "lastRunId"`,
        summaryDecoder,
      );
      if (!row) continue;
      const summary = row;
      const lastRun: AgentRun | null = summary.lastRunId
        ? ((await database.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${summary.lastRunId}`, runDecoder)) ?? null)
        : null;
      out.push({
        thread,
        lastRun,
        runCount: summary.runCount,
        lastActivityAt: new Date(summary.lastActivityAt),
      });
    }
    return out;
  }
}
