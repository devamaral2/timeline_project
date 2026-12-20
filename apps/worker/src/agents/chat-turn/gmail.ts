import type { AgentCapability } from "@repo/agents";
import { composioToolExecutorFromEnv } from "@repo/connections";
import { createGmailCapability, type GmailPort } from "../gmail-capability/gmail-capability";
import { hasEmailCommand } from "./commands";
import type { TurnContext } from "./destination";

/** Onde a conversa guarda que o dono ligou o Gmail nela (`agent_conversations.meta`). */
export const GMAIL_META_KEY = "gmailEnabled";

/**
 * A capability do Gmail do turno: so nas conversas em que o dono ligou o acesso com `/email` (a escolha fica na conversa, os
 * turnos seguintes a mantem). Conversa sem a escolha, e execucao sem conversa, nao ganham o Gmail. O agente geral e o modo
 * modelo do pi a montam daqui; a execucao agendada nao.
 */
export async function gmailCapabilities(ctx: TurnContext, port: GmailPort | undefined = composioToolExecutorFromEnv()): Promise<AgentCapability[]> {
  const conversationId = ctx.run.conversationId;
  if (!conversationId) return [];
  const asked = hasEmailCommand(ctx.turn.text);
  const conversation = await ctx.store.conversations.get(conversationId, ctx.run.userId);
  if (!conversation) return [];
  if (asked && conversation.meta[GMAIL_META_KEY] !== true) {
    await ctx.store.conversations.update(conversationId, { meta: { [GMAIL_META_KEY]: true } }, ctx.run.userId);
  } else if (!asked && conversation.meta[GMAIL_META_KEY] !== true) {
    return [];
  }
  return [createGmailCapability({ port, store: ctx.store, run: ctx.run, confirmLease: () => ctx.confirmLease() })];
}

/**
 * A conversa usa o Gmail neste turno (a escolha guardada na conversa ou o `/email` do texto)? O Gmail so existe no caminho de
 * antes dos papeis (o Composio ainda nao chegou aos papeis): o turno dela nunca monta um papel.
 */
export async function usesGmail(ctx: TurnContext): Promise<boolean> {
  const conversationId = ctx.run.conversationId;
  if (!conversationId) return false;
  if (hasEmailCommand(ctx.turn.text)) return true;
  const conversation = await ctx.store.conversations.get(conversationId, ctx.run.userId);
  return conversation?.meta[GMAIL_META_KEY] === true;
}
