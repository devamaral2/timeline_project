import { maskSecrets, sanitizeForRecord } from "@repo/sanitizer";
import { rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import type { AgentRun } from "./records";
import { ThreadNotFoundError } from "./errors";
import { insertThreadIn, titleOfRun } from "./threads-repository";
import { markOutsideReadIn, type RunOrigin, runOriginIn } from "./origin";
import { runsTable, type RunStatus } from "./tables";

const runDecoder = rowDecoder(runsTable.columns);

/** A execucao nao muda mais de estado. `awaiting_user` nao: a resposta da pessoa a continua (ADR 0046). */
export const isTerminal = (status: RunStatus): boolean => status === "succeeded" || status === "failed" || status === "cancelled";

export interface NewRunRow {
  id: string;
  userId: string;
  agentId?: string;
  kind: string;
  projectId?: string;
  /** O projeto padrao da pessoa, resolvido antes da transacao: so vale para a thread nova que nao tem projeto (ver `StoreOptions.defaultProject`). */
  fallbackProjectId?: string;
  conversationId?: string;
  /** A thread em que a execucao entra (a da mesma pessoa); vale sobre a conversa e sobre a execucao de origem. */
  threadId?: string;
  /** A execucao que causou esta: a nova entra na thread dela (o calculo do alimento que um turno de chat criou). */
  originRunId?: string;
  /** A classe com que a execucao nasce (ADR 0082); sem ela, a da execucao de origem e, sem origem, `model`. */
  origin?: RunOrigin;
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

interface ResolvedThread {
  id: string;
  projectId: string | null;
}

/**
 * A thread da execucao que nasce, na ordem: a dada (`threadId`), a da conversa de que e turno (mesmo id), a da execucao que a
 * causou (`originRunId`, so a da mesma pessoa), a rotina do agente (uma por tarefa agendada) e, por fim, uma thread nova com
 * o id da propria execucao. E por aqui que toda execucao passa: ninguem cria uma execucao sem thread, e a thread nova nasce na
 * transacao da execucao (a que o `dedupeKey` ja tinha nao deixa uma thread vazia para tras).
 */
async function resolveThread(tx: SqlExecutor, row: NewRunRow): Promise<ResolvedThread> {
  const owned = (id: string) =>
    tx.get<{ id: string; projectId: string | null }>(
      sql`SELECT id, project_id AS "projectId" FROM agent_threads WHERE id = ${id} AND user_id = ${row.userId}`,
    );
  if (row.threadId !== undefined) {
    const found = await owned(row.threadId);
    if (!found) throw new ThreadNotFoundError(row.threadId);
    return found;
  }
  if (row.conversationId !== undefined) {
    const found = await owned(row.conversationId);
    if (found) return found;
  }
  if (row.originRunId !== undefined) {
    const origin = await tx.get<{ threadId: string }>(
      sql`SELECT thread_id AS "threadId" FROM agent_runs WHERE id = ${row.originRunId} AND user_id = ${row.userId}`,
    );
    const found = origin ? await owned(origin.threadId) : undefined;
    if (found) return found;
  }
  if (row.agentId !== undefined) {
    const routine = await tx.get<{ id: string; projectId: string | null }>(
      sql`SELECT id, project_id AS "projectId" FROM agent_threads WHERE user_id = ${row.userId} AND routine_agent_id = ${row.agentId}`,
    );
    if (routine) return routine;
  }
  await insertThreadIn(tx, {
    id: row.id,
    userId: row.userId,
    kind: "run",
    title: titleOfRun(row.payload, row.meta, row.kind),
    projectId: row.projectId ?? row.fallbackProjectId ?? null,
    at: row.at,
  });
  return { id: row.id, projectId: row.projectId ?? row.fallbackProjectId ?? null };
}

/**
 * Insere a linha da execucao, na transacao de quem chama (a execucao com job e a relatada de fora compartilham). O projeto
 * dela e o dado ou o da thread; sem nenhum dos dois, fica nulo (so o store dos testes faz isso: a API manda sempre um).
 */
export async function insertRun(tx: SqlExecutor, row: NewRunRow): Promise<void> {
  const thread = await resolveThread(tx, row);
  const origin = row.origin ?? (row.originRunId === undefined ? undefined : await runOriginIn(tx, row.originRunId, row.userId));
  await tx.execute(
    runsTable.insert({
      id: row.id,
      userId: row.userId,
      agentId: row.agentId ?? null,
      kind: row.kind,
      projectId: row.projectId ?? thread.projectId ?? row.fallbackProjectId ?? null,
      conversationId: row.conversationId ?? null,
      threadId: thread.id,
      externalKey: row.externalKey ?? null,
      status: row.status,
      phase: row.phase ?? null,
      payload: row.payload ?? {},
      meta: row.meta ?? {},
      result: row.result === undefined ? null : sanitizeForRecord(row.result),
      error: row.error == null ? null : maskSecrets(row.error),
      createdAt: row.at,
      updatedAt: row.at,
      startedAt: row.startedAt ?? null,
      finishedAt: row.finishedAt ?? null,
    }),
  );
  if (origin === "tool") await markOutsideReadIn(tx, row.id);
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
