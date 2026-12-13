import { type AgentsStore, createFoodGenerationRuns } from "@repo/agents/store";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { WorkerFeature } from "../../../runtime/worker-runtime";
import { SweepPendingFoodsUseCase } from "./sweep-pending-foods";

export { PENDING_FOOD_GRACE_MS } from "./sweep-pending-foods";

export interface PendingFoodsFeatureOptions {
  store: AgentsStore;
  /** O `app.db`: de la saem os alimentos pendentes. */
  appDatabase: SqliteDatabase;
  logger: LogSink;
  /** De quanto em quanto tempo varre (padrao: um minuto). */
  intervalMs?: number;
  clock?: () => Date;
}

const DEFAULT_SWEEP_MS = 60 * 1000;

/**
 * A varredura dos alimentos pendentes sem a execucao `food-generation` (S14b da #354): fecha a janela entre o commit do alimento
 * e a abertura direta da execucao. Roda ao subir, para reparar o que uma queda deixou, e a cada intervalo.
 */
export function createPendingFoodsFeature(options: PendingFoodsFeatureOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_MS;
  const sweep = new SweepPendingFoodsUseCase({
    foods: new SqliteArtifactRepository(options.appDatabase),
    runs: createFoodGenerationRuns(options.store),
    clock: options.clock,
  });
  const sweeper = new LifecycleSweeper(sweep, options.logger, intervalMs, "Pending foods", { onStart: true });
  return { name: "reported-runs-pending-foods", intervalMs, start: () => sweeper.start(), stop: () => sweeper.stop() };
}
