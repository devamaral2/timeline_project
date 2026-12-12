import type { AgentsStore } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../../runtime/worker-runtime";
import { SweepPlacingTranscriptionRunsUseCase } from "./sweep-placing-runs";

export { PLACING_STALE_AFTER_MS } from "./sweep-placing-runs";

export interface PlacingRunsFeatureOptions {
  store: AgentsStore;
  logger: LogSink;
  /** De quanto em quanto tempo varre (padrao: um minuto). */
  intervalMs?: number;
  /** O relogio da idade: os testes o controlam. */
  clock?: () => Date;
}

const DEFAULT_SWEEP_MS = 60 * 1000;

/** A varredura das execucoes `transcription` que uma queda deixou em `placing` (S25 da #354); so toca o `agents.db`. */
export function createPlacingRunsFeature(options: PlacingRunsFeatureOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_MS;
  const sweeper = new LifecycleSweeper(new SweepPlacingTranscriptionRunsUseCase(options.store, options.clock), options.logger, intervalMs, "Transcription placing");
  return { name: "reported-runs-transcription-placing", intervalMs, start: () => sweeper.start(), stop: () => sweeper.stop() };
}
