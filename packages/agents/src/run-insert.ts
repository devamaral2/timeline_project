import { rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import type { AgentRun } from "./records";
import { runsTable, type RunStatus } from "./tables";

const runDecoder = rowDecoder(runsTable.columns);

export const isTerminal = (status: RunStatus): boolean => status !== "queued" && status !== "running";

export interface NewRunRow {
  id: string;
  userId: string;
  agentId?: string;
  kind: string;
  projectId?: string;
  conversationId?: string;
  externalKey?: string;
  status?: RunStatus;
  phase?: string;
  payload?: unknown;
  meta?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  at: Date;
  startedAt?: Date;
  finishedAt?: Date;
}

/** Insere a linha da execucao, na transacao de quem chama (a execucao com job e a relatada de fora compartilham). */
export async function insertRun(tx: SqlExecutor, row: NewRunRow): Promise<void> {
  await tx.execute(
    runsTable.insert({
      id: row.id,
      userId: row.userId,
      agentId: row.agentId ?? null,
      kind: row.kind,
      projectId: row.projectId ?? null,
      conversationId: row.conversationId ?? null,
      externalKey: row.externalKey ?? null,
      status: row.status,
      phase: row.phase ?? null,
      payload: row.payload ?? {},
      meta: row.meta ?? {},
      result: row.result === undefined ? null : row.result,
      error: row.error ?? null,
      createdAt: row.at,
      updatedAt: row.at,
      startedAt: row.startedAt ?? null,
      finishedAt: row.finishedAt ?? null,
    }),
  );
}

export async function getRunIn(tx: SqlExecutor, id: string): Promise<AgentRun | undefined> {
  return tx.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${id}`, runDecoder);
}

export async function findRunByExternalKeyIn(
  tx: SqlExecutor,
  userId: string,
  kind: string,
  externalKey: string,
): Promise<AgentRun | undefined> {
  return tx.get(
    sql`SELECT ${runsTable.select()} FROM agent_runs
      WHERE user_id = ${userId} AND kind = ${kind} AND external_key = ${externalKey}`,
    runDecoder,
  );
}
