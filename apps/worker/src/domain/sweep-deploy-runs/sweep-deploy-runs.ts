import { DEPLOY_SWEEP_INTERVAL_MS, SweepDeployRunsUseCase } from "@repo/domain";
import { SqliteDeployRuns } from "@repo/domain/persistence";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { WorkerFeature } from "../../runtime/worker-runtime";

export interface SweepDeployRunsOptions {
  /** O `app.db`, aberto ja migrado pelo processo. */
  database: SqliteDatabase;
  logger: LogSink;
  /** De quanto em quanto tempo varre. Sem valor, o do dominio (um minuto). */
  intervalMs?: number;
  /** O relogio das duas idades (10 minutos sem relato, 30 dias de log): os testes o controlam. */
  clock?: () => Date;
}

/**
 * A varredura do ciclo de vida da tarefa de deploy (ADR 0031): a execucao `running` sem relato por 10 minutos vira
 * interrompida e o texto dos logs com 30 dias sai. Trabalho deterministico sobre o `app.db`, sem IA: mora no contexto
 * `domain` do worker (antes rodava no processo da API).
 */
export function createSweepDeployRunsFeature(options: SweepDeployRunsOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEPLOY_SWEEP_INTERVAL_MS;
  const sweeper = new LifecycleSweeper(
    new SweepDeployRunsUseCase(new SqliteDeployRuns(options.database), options.clock),
    options.logger,
    intervalMs,
    "Deploy",
  );
  return {
    name: "sweep-deploy-runs",
    intervalMs,
    start: () => sweeper.start(),
    stop: () => sweeper.stop(),
  };
}
