import type { AgentsStore } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";

const SWEEP_MS = 60 * 1000;

/**
 * A varredura das geracoes que um worker que caiu deixou (ADR 0107): cada uma guarda a conversa inteira que ia ao modelo do
 * computador. Roda ao subir, porque e depois de uma queda que elas existem, e a cada minuto.
 */
export function createAbandonedGenerationsFeature(options: { store: Pick<AgentsStore, "machineGenerations">; logger: LogSink; intervalMs?: number }): WorkerFeature {
  const sweep = { execute: () => options.store.machineGenerations.removeAbandoned() };
  const sweeper = new LifecycleSweeper(sweep, options.logger, options.intervalMs ?? SWEEP_MS, "Abandoned generations", { onStart: true });
  return { name: "abandoned-generations", start: () => sweeper.start(), stop: () => sweeper.stop() };
}
