import type { LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { WorkerContext } from "../runtime/worker-runtime";
import { createSweepDeployRunsFeature } from "./sweep-deploy-runs/sweep-deploy-runs";

export interface DomainContextOptions {
  /** O `app.db`, aberto ja migrado. */
  database: SqliteDatabase;
  logger: LogSink;
  deploySweepMs?: number;
}

/**
 * O contexto `domain`: jobs deterministicos do produto, sem IA, sobre `packages/domain` e o `app.db`. Uma pasta por
 * feature. Hoje so a varredura da tarefa de deploy (ADR 0031); a do chat local e a das tarefas agendadas ainda rodam na
 * API, porque os stores delas ainda moram la.
 */
export function createDomainContext(options: DomainContextOptions): WorkerContext {
  return {
    name: "domain",
    features: [createSweepDeployRunsFeature({ database: options.database, logger: options.logger, intervalMs: options.deploySweepMs })],
  };
}
