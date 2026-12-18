import type { AgentsStore } from "./agents-store";
import type { AgentMessage } from "./pi";
import type { JobFence, NewRunEvent } from "./records";
import type { CompactionSeed } from "./context-compactor";
import type { CompactionTrigger } from "./context-compactor";
import type { LoopUpdate } from "./service-protocol";

export const DEFAULT_DELTA_FLUSH_CHARS = 400;

/**
 * A metade de persistencia de uma execucao de agente: grava no log do `agents.db` o que o laco produz (`message`, `text`,
 * `tool.*`...), com a posse do job (`fence`) conferida em toda escrita. `runAgent` (laco no proprio worker) e o
 * `RemoteAgentRunner` (laco no servico do agente) gravam pelo mesmo escritor, entao o log e igual nos dois caminhos.
 */
export interface RunLogWriter {
  /** Grava a atualizacao do laco; o texto e juntado e gravado a cada tanto de caracteres, ou antes de qualquer outra linha. */
  update(update: LoopUpdate): Promise<void>;
  /** Grava uma mensagem da transcricao. */
  message(message: AgentMessage): Promise<void>;
  /** Grava uma compactacao (`compaction`): o resumo e onde a transcricao passa a valer; a retomada parte dela. */
  compaction(entry: CompactionEntry): Promise<void>;
  /** Grava o texto que ainda esta juntado. */
  flush(): Promise<void>;
}

/** O que o log guarda de uma compactacao: a linha `compaction`, com o resumo inteiro (a API so entrega os tamanhos). */
export interface CompactionEntry extends CompactionSeed {
  tokensBefore: number;
  tokensAfter: number;
  trigger: CompactionTrigger;
}

export interface RunLogWriterOptions {
  store: AgentsStore;
  runId: string;
  fence?: JobFence;
  /** Os deltas de texto sao juntados e gravados a cada tanto de caracteres. */
  deltaFlushChars?: number;
}

/** O que o log guarda de cada atualizacao: o tipo e o resto como carga. */
function entryOf(update: Exclude<LoopUpdate, { type: "text" }>): NewRunEvent {
  const { type, ...payload } = update;
  return { type, payload };
}

export function createRunLogWriter(options: RunLogWriterOptions): RunLogWriter {
  const { store, runId, fence } = options;
  const flushChars = options.deltaFlushChars ?? DEFAULT_DELTA_FLUSH_CHARS;
  let pendingText = "";

  const emit = async (entries: readonly NewRunEvent[]) => {
    const all = pendingText === "" ? entries : [{ type: "text", payload: { delta: pendingText } }, ...entries];
    pendingText = "";
    if (all.length > 0) await store.log.append(runId, all, fence);
  };

  return {
    async update(update) {
      if (update.type === "text") {
        pendingText += update.delta;
        if (pendingText.length >= flushChars) await emit([]);
        return;
      }
      await emit([entryOf(update)]);
    },
    message: (message) => emit([{ type: "message", payload: { message } }]),
    compaction: (entry) => emit([{ type: "compaction", payload: { ...entry } }]),
    flush: () => emit([]),
  };
}
