import type { LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { WorkerContext } from "../runtime/worker-runtime";

export interface DomainContextOptions {
  /** O `app.db`, aberto ja migrado. */
  database: SqliteDatabase;
  logger: LogSink;
}

/**
 * O contexto `domain`: jobs deterministicos do produto, sem IA, sobre `packages/domain` e o `app.db`. Uma pasta por
 * feature. Hoje nenhuma: a varredura do deploy (ADR 0031) saiu daqui para a feature `reported-runs` do contexto `agents`
 * quando o deploy passou a ser execucao do `agents.db` (#354); o esqueleto fica para o primeiro job deterministico que
 * escreva no `app.db` de verdade.
 */
export function createDomainContext(_options: DomainContextOptions): WorkerContext {
  return { name: "domain", features: [] };
}
