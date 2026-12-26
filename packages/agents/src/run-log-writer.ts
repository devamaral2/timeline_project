import { createSecretStream, type RecordEntry, sanitizeEntries, textEntry } from "@repo/sanitizer";
import type { AgentsStore } from "./agents-store";
import type { AgentMessage } from "./pi";
import type { JobFence } from "./records";
import type { CompactionSeed } from "./context-compactor";
import type { CompactionTrigger, LoopUpdate } from "./loop-update";

export const DEFAULT_DELTA_FLUSH_CHARS = 400;

/**
 * Quem esconde segredos pelo valor no que a execucao grava (a `SecretMask` de `@repo/runtime`, que este pacote nao importa).
 * `holdback` diz quantos caracteres do fim de um texto ainda podem ser o comeco de um segredo.
 */
export interface SecretRedactor {
  text(value: string): string;
  holdback(value: string): number;
  deep<T>(value: T): T;
}

/**
 * A metade de persistencia de uma execucao de agente: grava no log do `agents.db` o que o laco produz (`message`, `text`,
 * `tool.*`...), com a posse do job (`fence`) conferida em toda escrita. `runAgent` grava por ele.
 *
 * Tudo sai sem os segredos de formato conhecido (`@repo/sanitizer`), somado a mascara por valor exato de quem chama.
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
  /** Tudo o que o escritor grava passa por ele, inclusive um segredo partido entre dois pedacos de texto. */
  redact?: SecretRedactor;
}

/** O que o log guarda de cada atualizacao: o tipo e o resto como carga. */
function entryOf(update: Exclude<LoopUpdate, { type: "text" }>): RecordEntry {
  const { type, ...payload } = update;
  return { type, payload };
}

export function createRunLogWriter(options: RunLogWriterOptions): RunLogWriter {
  const { store, runId, fence, redact } = options;
  const flushChars = options.deltaFlushChars ?? DEFAULT_DELTA_FLUSH_CHARS;
  const stream = createSecretStream(redact);

  /** `partial`: o texto ainda esta chegando, e o rabo que pode ser o comeco de um segredo espera o pedaco seguinte. */
  const emit = async (entries: readonly RecordEntry[], partial = false) => {
    const delta = partial ? stream.release() : stream.flush();
    const rows = sanitizeEntries(redact ? entries.map((entry) => ({ ...entry, payload: redact.deep(entry.payload) })) : entries);
    const all = delta === "" ? rows : [textEntry(delta), ...rows];
    if (all.length > 0) await store.log.append(runId, all, fence);
  };

  return {
    async update(update) {
      if (update.type === "text") {
        stream.push(update.delta);
        if (stream.fresh >= flushChars) await emit([], true);
        return;
      }
      await emit([entryOf(update)]);
    },
    message: (message) => emit([{ type: "message", payload: { message } }]),
    compaction: (entry) => emit([{ type: "compaction", payload: { ...entry } }]),
    flush: () => emit([]),
  };
}
