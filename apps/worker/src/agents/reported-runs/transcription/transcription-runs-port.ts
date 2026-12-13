import { type AgentsStore, markTranscriptionPlaced, openTranscriptionRun } from "@repo/agents/store";
import type { TranscriptionPlacement, TranscriptionRunsPort } from "@repo/domain";

/**
 * A porta das execucoes `transcription` que o planejador do chat usa (S06b, S25), sobre o `agents.db`: abrir (idempotente
 * por dia e video), liberar para o servico local depois do lote e descartar a que o reenvio de uma chamada abriu a toa.
 * A API tem a sua propria ponta (`AgentsStoreTranscriptionRuns`): as duas dividem so as funcoes de `@repo/agents/store`.
 */
export function createTranscriptionRunsPort(store: AgentsStore): TranscriptionRunsPort {
  return {
    async open(userId, input) {
      const { run, created } = await openTranscriptionRun(store, userId, input);
      const meta = run.meta as { readingTaskId?: string; artifactId?: string };
      const placement: TranscriptionPlacement | undefined =
        meta.readingTaskId && meta.artifactId ? { readingTaskId: meta.readingTaskId, artifactId: meta.artifactId } : undefined;
      return { requestId: run.id, created, ...(placement ? { placement } : {}) };
    },
    async placed(userId, requestId, place) {
      await markTranscriptionPlaced(store, userId, requestId, place);
    },
    async discard(userId, requestId) {
      await store.jobs.requestCancel(requestId, userId, { immediate: true });
    },
  };
}
