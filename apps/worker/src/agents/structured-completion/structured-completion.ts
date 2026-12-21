import {
  completeStructured,
  type JobFence,
  ModelUnavailableError,
  type ResolvedModel,
  RunFailedError,
  StructuredCompletionError,
} from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import type { StructuredCompletion } from "@repo/voice";

/**
 * Como uma falha da chamada ao modelo fecha a execucao: `StructuredCompletionError` diz sozinha se repetir pode dar certo,
 * e um modelo indisponivel nunca da. O que nao e do modelo (o cancelamento, o lease perdido) passa como estava, para o
 * worker o tratar.
 */
export function toRunFailure(error: unknown): unknown {
  if (error instanceof StructuredCompletionError) return new RunFailedError(error.message, error.retryable);
  if (error instanceof ModelUnavailableError) return new RunFailedError(error.message, false);
  return error;
}

export interface StructuredCompletionForOptions {
  model: ResolvedModel;
  /** O `agents.db`: cada chamada ao modelo grava o `usage` na execucao, com a posse do job. */
  store: AgentsStore;
  runId: string;
  fence: JobFence;
  /** Aborta no cancelamento, na perda do lease e no desligamento do worker. */
  signal: AbortSignal;
  /** O orcamento da chamada inteira, com as repeticoes do runtime. Estourou, falha e o worker tenta de novo. */
  timeoutMs?: number;
}

/**
 * A porta `StructuredCompletion` de `@repo/voice` (e a de `@repo/routing`, que tem a mesma forma) sobre o `completeStructured`:
 * o pacote de IA entrega as instrucoes, o texto e o schema, e o runtime chama o modelo escolhido, confere a resposta e grava o
 * custo na execucao. Falhas do modelo sobem como `RunFailedError`.
 */
export function structuredCompletionFor(options: StructuredCompletionForOptions): StructuredCompletion {
  return async (request) => {
    try {
      const result = await completeStructured({
        model: options.model,
        system: request.system,
        messages: [{ role: "user", content: request.prompt }],
        schema: request.schema,
        toolName: request.toolName,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
        run: { store: options.store, runId: options.runId, fence: options.fence },
      });
      return { value: result.value, model: result.model, provider: result.provider };
    } catch (error) {
      throw toRunFailure(error);
    }
  };
}
