import type { AgentsStore } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../../runtime/worker-runtime";
import type { TranscriptionDocumentWriter } from "../../format-transcription/document-writer";
import { SweepExpiredTranscriptionLeasesUseCase } from "./sweep-expired-leases";

export { LEASE_EXPIRED_NOTICE } from "./sweep-expired-leases";

export interface ExpiredLeasesFeatureOptions {
  store: AgentsStore;
  writer: TranscriptionDocumentWriter;
  logger: LogSink;
  /** De quanto em quanto tempo varre (padrao: um minuto). */
  intervalMs?: number;
}

const DEFAULT_SWEEP_MS = 60 * 1000;

/** A varredura dos pedidos de transcricao cujo lease o servico local deixou vencer (revisao do #346); escreve o aviso no `app.db`. */
export function createExpiredLeasesFeature(options: ExpiredLeasesFeatureOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_MS;
  const sweeper = new LifecycleSweeper(new SweepExpiredTranscriptionLeasesUseCase(options.store, options.writer), options.logger, intervalMs, "Transcription leases");
  return { name: "reported-runs-transcription-leases", intervalMs, start: () => sweeper.start(), stop: () => sweeper.stop() };
}
