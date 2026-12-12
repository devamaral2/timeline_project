import type { AgentsStore } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../../runtime/worker-runtime";
import { SweepSavedContentRunsUseCase } from "./sweep-saved-content-runs";

export { SAVED_CONTENT_STALE_AFTER_MS } from "./sweep-saved-content-runs";

export interface SavedContentFeatureOptions {
  store: AgentsStore;
  logger: LogSink;
  /** De quanto em quanto tempo varre (padrao: um minuto). */
  intervalMs?: number;
  /** O relogio da idade: os testes o controlam. */
  clock?: () => Date;
}

const DEFAULT_SWEEP_MS = 60 * 1000;

/**
 * A varredura do conteudo guardado (S25 da #354): fecha as execucoes `save-content` que uma queda deixou `running` (a
 * execucao nasce antes do artefato, D11). Mora ao lado da varredura do deploy, em `reported-runs`, e so toca o `agents.db`.
 */
export function createSavedContentFeature(options: SavedContentFeatureOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_MS;
  const sweeper = new LifecycleSweeper(new SweepSavedContentRunsUseCase(options.store, options.clock), options.logger, intervalMs, "Saved content");
  return { name: "reported-runs-saved-content", intervalMs, start: () => sweeper.start(), stop: () => sweeper.stop() };
}
