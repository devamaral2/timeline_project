import { sql, type SqlExecutor } from "@repo/sqlite";

/**
 * Quantas execucoes abertas (na fila ou rodando) uma pessoa tem ao mesmo tempo. E o unico lugar que diz o numero, e
 * `enqueueInTransaction`, por onde passa toda execucao com job, e o unico que o cobra. As do proprio sistema (`systemOwned`) nao
 * sao recusadas nem contam, e a relatada de fora (sem job) nao ocupa vaga: ninguem aqui a roda.
 */
export const MAX_OPEN_RUNS_PER_USER = 10;

export const openRunLimitMessage = (limit: number) =>
  `Você já tem ${limit} pedidos em andamento. Espere um deles terminar, ou cancele algum, e tente de novo.`;

/** A pessoa ja esta no teto: nada e criado. */
export class OpenRunLimitError extends Error {
  constructor(readonly limit: number) {
    super(openRunLimitMessage(limit));
    this.name = "OpenRunLimitError";
  }
}

/** Na transacao que cria a execucao, para dois pedidos ao mesmo tempo nao passarem os dois pela ultima vaga. */
export async function assertOpenRunSlotIn(tx: SqlExecutor, userId: string): Promise<void> {
  const row = await tx.get<{ open: number }>(
    sql`SELECT count(*) AS "open" FROM agent_jobs WHERE user_id = ${userId} AND status IN ('queued', 'running') AND system_owned = 0`,
  );
  if ((row?.open ?? 0) >= MAX_OPEN_RUNS_PER_USER) throw new OpenRunLimitError(MAX_OPEN_RUNS_PER_USER);
}
