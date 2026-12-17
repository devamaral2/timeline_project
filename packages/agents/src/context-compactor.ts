import {
  type AppliedCompaction,
  type CompactionSettings,
  estimateContextTokens,
  estimateTokens,
  generateSummary,
  prepareCompaction,
  projectContext,
  shouldCompact,
} from "./compaction";
import type { Api, AgentMessage, Model, StreamFn, Usage } from "./pi";
import type { CompactionTrigger } from "./service-protocol";

/** O ponto de retomada de uma compactacao ja gravada: o resumo e onde a transcricao passa a valer. */
export interface CompactionSeed {
  /** Quantas mensagens a transcricao tinha quando ela foi feita: so as respostas dali em diante tem `usage` confiavel. */
  seq: number;
  summary: string;
  /** A posicao (na transcricao inteira) da primeira mensagem que ficou fora do resumo. */
  firstKeptSeq: number;
}

export type { CompactionTrigger };

/** Uma compactacao feita: o que o worker grava no log da execucao (`compaction`) e a chamada do resumo, que custa. */
export interface CompactionInfo extends CompactionSeed {
  tokensBefore: number;
  tokensAfter: number;
  trigger: CompactionTrigger;
  /** O gasto da chamada que fez o resumo: conta em `usage` com `purpose: "compaction"`. */
  usage: Usage;
}

export interface ContextCompactorOptions {
  model: Model<Api>;
  streamFn: StreamFn;
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
  sessionId?: string;
  settings: CompactionSettings;
  /** A ultima compactacao gravada (a retomada): o resumo vale desde o primeiro `transformContext`. */
  seed?: CompactionSeed;
  /**
   * Chamado com a compactacao feita; resolve quando ela esta gravada (o laco a espera, igual a uma mensagem). Lancar derruba a
   * execucao: uma compactacao que nao ficou gravada faria a retomada ver outro contexto.
   */
  onCompact(info: CompactionInfo): Promise<void> | void;
  log?: (message: string, error?: unknown) => void;
}

/** `nothing`: nao ha o que resumir (o que vale guardar ja cobre tudo); `failed`: o resumo nao saiu. */
export type CompactResult = "compacted" | "nothing" | "failed";

export interface ContextCompactor {
  /** O contexto da proxima chamada ao modelo: compacta antes se passou do limite. So lanca se `onCompact` lancar. */
  transformContext(messages: AgentMessage[], signal?: AbortSignal): Promise<AgentMessage[]>;
  /** Compacta agora (estouro do provedor, `/compact`). */
  compact(messages: AgentMessage[], trigger: CompactionTrigger, signal?: AbortSignal, instructions?: string): Promise<CompactResult>;
}

/**
 * A compactacao no `transformContext` do `Agent`: a transcricao do agente nunca encolhe (a posicao de cada mensagem e o `seq`
 * dela no log), e o que o modelo ve e `projectContext(transcricao, ultima compactacao)`. A compactacao e uma linha a mais no
 * log, entao a retomada monta a mesma vista da transcricao e do `seed`.
 */
export function createContextCompactor(options: ContextCompactorOptions): ContextCompactor {
  const { model, settings } = options;
  let applied: AppliedCompaction | undefined = options.seed
    ? { summary: options.seed.summary, firstKeptIndex: options.seed.firstKeptSeq }
    : undefined;
  let usageValidFrom = options.seed?.seq ?? 0;
  /** O resumo falhou numa chamada automatica: nao repete a cada rodada (cada tentativa custa um pedido grande). */
  let autoFailed = false;

  /** O tamanho do contexto que o modelo veria: o `usage` da ultima resposta valida mais a estimativa do resto. */
  const contextTokens = (messages: AgentMessage[]): number => {
    const estimate = estimateContextTokens(messages, usageValidFrom);
    if (estimate.lastUsageIndex !== null) return estimate.tokens;
    return projectContext(messages, applied).reduce((sum, message) => sum + estimateTokens(message), 0);
  };

  const compact: ContextCompactor["compact"] = async (messages, trigger, signal, instructions) => {
    const prepared = prepareCompaction(messages, {
      boundaryStart: applied?.firstKeptIndex ?? 0,
      keepRecentTokens: settings.keepRecentTokens,
    });
    if (!prepared) return "nothing";
    const tokensBefore = contextTokens(messages);
    let generated: Awaited<ReturnType<typeof generateSummary>>;
    try {
      generated = await generateSummary({
        messages: prepared.messagesToSummarize,
        previousSummary: applied?.summary,
        instructions,
        model,
        streamFn: options.streamFn,
        getApiKey: options.getApiKey,
        signal,
        sessionId: options.sessionId,
      });
    } catch (error) {
      options.log?.("The context could not be summarized", error);
      return "failed";
    }
    const next: AppliedCompaction = { summary: generated.summary, firstKeptIndex: prepared.firstKeptIndex };
    const tokensAfter = projectContext(messages, next).reduce((sum, message) => sum + estimateTokens(message), 0);
    await options.onCompact({
      seq: messages.length,
      summary: next.summary,
      firstKeptSeq: next.firstKeptIndex,
      tokensBefore,
      tokensAfter,
      trigger,
      usage: generated.usage,
    });
    applied = next;
    usageValidFrom = messages.length;
    return "compacted";
  };

  return {
    compact,
    async transformContext(messages, signal) {
      if (settings.enabled && !autoFailed && shouldCompact(contextTokens(messages), model.contextWindow, settings)) {
        if ((await compact(messages, "auto", signal)) === "failed") autoFailed = true;
      }
      return projectContext(messages, applied);
    },
  };
}
