import type { AgentMessage, Api, Model, StreamFn, Usage } from "./pi";
import { generateSummary, isSmallWindow } from "./compaction";
import { frameContent, PAST_PERSON_ORIGIN } from "@repo/runtime/content-frame";
import { estimateTextTokens, estimateTokensOfChars } from "./token-estimate";

/**
 * O historico da conversa entre turnos (item 6.4 do TDD do servico do agente): um orcamento de tokens com o resumo da
 * conversa, no lugar das ultimas 20 trocas. Vale para os dois caminhos (o laco no worker e o laco no servico), porque o
 * worker monta o historico e o entrega como o texto das trocas anteriores.
 *
 * Os dois numeros sao constantes com valor padrao e viram parametro de quem monta o turno: o catalogo de papeis (#393) pode
 * anexar valores proprios a cada papel sem mexer aqui.
 */
export interface HistorySettings {
  /** Quantos tokens de trocas recentes entram, no maximo, como estao (sem contar o resumo). */
  historyBudgetTokens: number;
  /** O resumo e gerado quando as trocas que ficaram fora do orcamento passam disto. */
  summaryTriggerTokens: number;
}

export const DEFAULT_HISTORY_SETTINGS: HistorySettings = { historyBudgetTokens: 30_000, summaryTriggerTokens: 30_000 };

export function resolveHistorySettings(settings?: Partial<HistorySettings>): HistorySettings {
  return { ...DEFAULT_HISTORY_SETTINGS, ...settings };
}

/** O orcamento na janela deste modelo: numa pequena, um oitavo dela, para caberem as instrucoes, as ferramentas e a resposta. */
export function historyForWindow(settings: HistorySettings, contextWindow: number): HistorySettings {
  if (!isSmallWindow(contextWindow)) return settings;
  const most = Math.floor(contextWindow / 8);
  return { historyBudgetTokens: Math.min(settings.historyBudgetTokens, most), summaryTriggerTokens: Math.min(settings.summaryTriggerTokens, most) };
}

/** Uma troca da conversa: o pedido da pessoa e a resposta do agente. `id` e o da execucao do turno (ordenavel). */
export interface HistoryTurn {
  id: string;
  question: string;
  answer: string;
}

/** O resumo da conversa, em `agent_conversations.meta.summary`: vale para as trocas ate `summarizedThroughTurnId`, inclusive. */
export interface ConversationSummary {
  text: string;
  summarizedThroughTurnId: string;
}

export { estimateTextTokens };

/** Uma entrada do historico que o turno recebe: a fala da pessoa, a resposta do agente ou o resumo das trocas antigas. So texto. */
export interface HistoryEntry {
  role: "user" | "assistant" | "summary";
  text: string;
}

const HISTORY_ORIGINS: Record<HistoryEntry["role"], string> = {
  user: PAST_PERSON_ORIGIN,
  assistant: "conversa anterior, agente",
  summary: "resumo da conversa",
};

/**
 * A conversa anterior como um bloco proprio, separado do pedido (`context` no laco): cada entrada emoldurada com a origem, da
 * mais antiga a mais nova (ADR 0080). `undefined` sem historico.
 */
export function historyBlock(history: readonly HistoryEntry[]): string | undefined {
  if (history.length === 0) return undefined;
  return [
    "# Conversa anterior",
    "As trocas anteriores desta conversa (só o texto), da mais antiga para a mais nova, cada uma com a origem. O pedido de agora vem depois deste bloco.",
    "",
    ...history.map((entry) => frameContent(HISTORY_ORIGINS[entry.role], entry.text)),
  ].join("\n");
}

export function historyTurnTokens(turn: HistoryTurn): number {
  return estimateTokensOfChars(turn.question.length + turn.answer.length);
}

/** O resumo valido dos metadados da conversa; qualquer outra forma (ou texto vazio) e como nao ter resumo. */
export function readConversationSummary(meta: Record<string, unknown> | undefined): ConversationSummary | undefined {
  const value = meta?.summary as { text?: unknown; summarizedThroughTurnId?: unknown } | null | undefined;
  if (typeof value?.text !== "string" || value.text === "") return undefined;
  if (typeof value.summarizedThroughTurnId !== "string" || value.summarizedThroughTurnId === "") return undefined;
  return { text: value.text, summarizedThroughTurnId: value.summarizedThroughTurnId };
}

export interface HistoryPlan {
  /** As trocas que entram como estao, da mais antiga a mais nova. */
  recent: HistoryTurn[];
  recentTokens: number;
  /** As mais antigas, que nao couberam: vao para o resumo. */
  outside: HistoryTurn[];
  outsideTokens: number;
  /** O que ficou de fora passa do gatilho: hora de gerar o resumo. */
  summarize: boolean;
}

/**
 * Divide as trocas ainda nao resumidas (da mais antiga a mais nova) entre as recentes, que cabem no orcamento, e as de fora.
 * Anda do fim para o comeco e para na primeira que nao cabe: o que ficou de fora e sempre um bloco contiguo do comeco, entao
 * o resumo cobre "ate a troca X" sem buracos. Uma troca sozinha maior que o orcamento nao entra, para o historico nunca
 * passar do orcamento.
 */
export function planHistory(turns: readonly HistoryTurn[], settings: HistorySettings): HistoryPlan {
  let recentTokens = 0;
  let firstRecent = turns.length;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const tokens = historyTurnTokens(turns[index] as HistoryTurn);
    if (recentTokens + tokens > settings.historyBudgetTokens) break;
    recentTokens += tokens;
    firstRecent = index;
  }
  const outside = turns.slice(0, firstRecent);
  const outsideTokens = outside.reduce((sum, turn) => sum + historyTurnTokens(turn), 0);
  return {
    recent: turns.slice(firstRecent),
    recentTokens,
    outside,
    outsideTokens,
    summarize: outsideTokens > settings.summaryTriggerTokens,
  };
}

export interface SummarizeTurnsOptions {
  turns: readonly HistoryTurn[];
  /** O resumo ate aqui: o novo o incorpora e o substitui. */
  previousSummary?: string;
  /** "foque em...": a instrucao que a pessoa deu ao `/compact`. */
  instructions?: string;
  model: Model<Api>;
  streamFn: StreamFn;
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
  signal?: AbortSignal;
  sessionId?: string;
}

/** As trocas como mensagens do pi, para o mesmo prompt de resumo da compactacao da execucao (`generateSummary`). */
function turnMessages(turns: readonly HistoryTurn[]): AgentMessage[] {
  return turns.flatMap((turn) => [
    { role: "user", content: [{ type: "text", text: turn.question }], timestamp: 0 },
    { role: "assistant", content: [{ type: "text", text: turn.answer }], timestamp: 0 },
  ]) as unknown as AgentMessage[];
}

/** O resumo das trocas, feito pelo modelo do turno com o prompt portado do pi (ADR 0052). Lanca se o modelo nao entrega. */
export async function summarizeTurns(options: SummarizeTurnsOptions): Promise<{ summary: string; usage: Usage }> {
  const { turns, ...rest } = options;
  return generateSummary({ ...rest, messages: turnMessages(turns) });
}
