import {
  type ConversationSummary,
  estimateTextTokens,
  type HistorySettings,
  type HistoryTurn,
  historyTurnTokens,
  isCatalogProvider,
  LeaseLostError,
  type ModelChoice,
  planHistory,
  readConversationSummary,
  RunCancelledError,
  summarizeTurns,
} from "@repo/agents";
import { parseCompactCommand } from "./commands";
import type { HistoryEntry, TurnContext } from "./destination";
import { createTurnUsageRecorder } from "./model/turn-log";

/**
 * O historico da conversa entre turnos (item 6.4 do TDD do servico do agente, ADR 0052): um orcamento de tokens com o resumo
 * da conversa, no lugar das ultimas 20 trocas. `ctx.history()` o entrega aos dois caminhos do destino `agent` (o laco no worker
 * e o laco no servico, que recebem o mesmo texto das trocas anteriores) e aos demais destinos.
 *
 * O resumo mora em `agent_conversations.meta.summary` (`{ text, summarizedThroughTurnId }`) e cobre as trocas ate aquele turno.
 * Quem o gera e o worker, com o modelo do turno: e uma chamada avulsa, sem ferramentas, entre dois turnos.
 */

/** Quantas execucoes da conversa se olham para achar as trocas que terminaram. */
const HISTORY_LOOKBACK = 200;

/** O rotulo do resumo no texto que o modelo le (o resumo entra como a primeira "fala" do historico). */
export const SUMMARY_LABEL = "Resumo da conversa até aqui (as trocas mais antigas, resumidas):";

function textField(value: unknown): string | undefined {
  const text = (value as { text?: unknown } | null | undefined)?.text;
  return typeof text === "string" && text !== "" ? text : undefined;
}

/** As trocas que terminaram antes deste turno e que o resumo ainda nao cobre, da mais antiga a mais nova. O `/compact` nao e troca. */
async function unsummarizedTurns(ctx: TurnContext, summary: ConversationSummary | undefined): Promise<HistoryTurn[]> {
  const { run } = ctx;
  if (!run.conversationId) return [];
  const runs = await ctx.store.runs.list(run.userId, { conversationId: run.conversationId, kind: run.kind, order: "desc", limit: HISTORY_LOOKBACK });
  const turns: HistoryTurn[] = [];
  for (const earlier of runs) {
    if (earlier.id >= run.id || earlier.status !== "succeeded") continue;
    if (summary && earlier.id <= summary.summarizedThroughTurnId) continue;
    const question = textField(earlier.payload);
    const answer = textField(earlier.result);
    if (!question || !answer || parseCompactCommand(question)) continue;
    turns.push({ id: earlier.id, question, answer });
  }
  return turns.reverse();
}

/** O modelo que resume: o do turno, se for do pi (o `claude_code` nao e). */
function summaryChoice(ctx: TurnContext): ModelChoice | undefined {
  const { requested, fallback } = ctx.model;
  const choice = requested && requested.provider !== "claude_code" ? requested : fallback;
  return choice;
}

/**
 * Resume as trocas junto com o resumo anterior, grava o resultado na conversa e o gasto da chamada em `usage` (`purpose:
 * "compaction"`). Lanca se o modelo nao entrega; o cancelamento e a perda do lease sobem.
 */
async function summarize(ctx: TurnContext, input: { turns: readonly HistoryTurn[]; previous?: ConversationSummary; instructions?: string }): Promise<ConversationSummary> {
  const choice = summaryChoice(ctx);
  if (!choice) throw new Error("There is no model to write the conversation summary");
  const resolved = await ctx.model.resolve(choice);
  const last = input.turns.at(-1);
  if (!last) throw new Error("There are no turns to summarize");
  const result = await summarizeTurns({
    turns: input.turns,
    previousSummary: input.previous?.text,
    instructions: input.instructions,
    model: resolved.model,
    streamFn: resolved.streamFn,
    signal: ctx.signal,
    sessionId: ctx.run.conversationId ?? ctx.run.id,
  });
  if (isCatalogProvider(choice.provider)) await createTurnUsageRecorder(ctx, choice, resolved.model).onCompactionUsage(result.usage);
  const summary: ConversationSummary = { text: ctx.keys.mask.text(result.summary), summarizedThroughTurnId: last.id };
  await ctx.store.conversations.update(ctx.run.conversationId as string, { meta: { summary } }, ctx.run.userId);
  return summary;
}

const mustPropagate = (ctx: TurnContext, error: unknown): boolean =>
  ctx.signal.aborted || error instanceof LeaseLostError || error instanceof RunCancelledError;

/**
 * `ctx.history()`: o resumo da conversa (quando ha) e as trocas mais recentes que cabem em `historyBudgetTokens`. Quando as
 * trocas que ficaram de fora do orcamento passam de `summaryTriggerTokens`, o resumo e gerado aqui. Um resumo que falha nao
 * derruba o turno: ele segue so com o orcamento, e o proximo turno tenta de novo.
 */
export async function loadHistory(ctx: TurnContext, settings: HistorySettings): Promise<HistoryEntry[]> {
  const conversationId = ctx.run.conversationId;
  if (!conversationId) return [];
  const conversation = await ctx.store.conversations.get(conversationId, ctx.run.userId);
  let summary = readConversationSummary(conversation?.meta);
  const plan = planHistory(await unsummarizedTurns(ctx, summary), settings);
  if (plan.summarize) {
    try {
      summary = await summarize(ctx, { turns: plan.outside, previous: summary });
    } catch (error) {
      if (mustPropagate(ctx, error)) throw error;
    }
  }
  const entries: HistoryEntry[] = plan.recent.flatMap((turn) => [
    { role: "user" as const, text: turn.question },
    { role: "assistant" as const, text: turn.answer },
  ]);
  return summary ? [{ role: "user", text: `${SUMMARY_LABEL}\n${summary.text}`, summary: true }, ...entries] : entries;
}

const tokens = (count: number): string => `~${count.toLocaleString("pt-BR")}`;

/**
 * O `/compact [instrucao]` (item 6.2): resume todas as trocas que o resumo ainda nao cobre e responde com uma linha dizendo
 * quanto ficou. Sem troca nova desde o ultimo resumo, nao chama o modelo: repetir o comando nao gera resumo novo.
 */
export async function compactConversation(ctx: TurnContext, input: { instructions?: string }): Promise<string> {
  const conversationId = ctx.run.conversationId;
  if (!conversationId) return "Não há conversa para compactar: o /compact vale dentro de uma conversa.";
  const conversation = await ctx.store.conversations.get(conversationId, ctx.run.userId);
  const previous = readConversationSummary(conversation?.meta);
  const turns = await unsummarizedTurns(ctx, previous);
  const summaryTokens = previous ? estimateTextTokens(previous.text) : 0;
  if (turns.length === 0) {
    return previous
      ? `Nada novo para compactar: a conversa já está resumida, em ${tokens(summaryTokens)} tokens.`
      : "Nada para compactar: a conversa ainda não tem trocas.";
  }
  const before = summaryTokens + turns.reduce((sum, turn) => sum + historyTurnTokens(turn), 0);
  try {
    const summary = await summarize(ctx, { turns, previous, instructions: input.instructions });
    return `Conversa compactada: de ${tokens(before)} para ${tokens(estimateTextTokens(summary.text))} tokens.`;
  } catch (error) {
    if (mustPropagate(ctx, error)) throw error;
    return "Não consegui compactar a conversa agora. Tente de novo em instantes.";
  }
}
