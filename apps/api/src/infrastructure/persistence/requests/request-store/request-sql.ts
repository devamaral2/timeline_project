import { c, type Db, rowDecoder, type SqlExecutor, type Tx } from "@repo/sqlite";
import { tasks } from "@repo/domain/persistence";

export type Row = Record<string, unknown>;

/** Quem executa SQL: a transacao do escritor em lote, uma transacao propria ou o banco solto. */
export type Executor = Pick<SqlExecutor, "execute">;

/** A transacao do escritor em lote, ou uma nova. */
export function inTransaction<T>(database: Db, tx: unknown | undefined, run: (tx: Tx) => Promise<T>): Promise<T> {
  if (tx) return run(tx as Tx);
  return database.transaction((own) => run(own));
}

// Formas de linha pequenas que mais de um modulo do store le.
export const ownerRow = rowDecoder({ userId: tasks.columns.userId });
export const idRow = rowDecoder({ id: c.text });
export const kindRow = rowDecoder({ kind: tasks.columns.kind, userId: tasks.columns.userId, status: tasks.columns.status });
export const closedRow = rowDecoder({ id: c.text, data: tasks.columns.data, status: tasks.columns.status });
