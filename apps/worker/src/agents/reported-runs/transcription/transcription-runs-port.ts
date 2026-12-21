import { type ReserveUsage } from "@repo/agents/catalog";
import { type AgentsStore, FreeLimitReachedError, freeLimitMessage, markTranscriptionPlaced, openTranscriptionRun } from "@repo/agents/store";
import type { TranscriptionPlacement, TranscriptionRunsPort } from "@repo/domain";

/**
 * A porta das execucoes `transcription` que o planejador do chat usa (S06b, S25), sobre o `agents.db`: abrir (idempotente
 * por dia e video), liberar para o servico local depois do lote e descartar a que o reenvio de uma chamada abriu a toa.
 * A API tem a sua propria ponta (`AgentsStoreTranscriptionRuns`): as duas dividem so as funcoes de `@repo/agents/store`.
 */
export function createTranscriptionRunsPort(store: AgentsStore, reserve: ReserveUsage): TranscriptionRunsPort {
  return {
    async open(userId, input) {
      // O pedido de transcricao conta um (spec #436): a vaga e tomada com a execucao, tambem quando quem pede e o agente.
      const usage = await reserve({ userId });
      const { run, created } = await openTranscriptionRun(store, userId, { ...input, usage }).catch((error: unknown) => {
        // O texto chega ao agente, como o erro da ferramenta, para ele o dizer a pessoa.
        if (error instanceof FreeLimitReachedError) throw new Error(freeLimitMessage(error.limit));
        throw error;
      });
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
