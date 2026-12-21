import type { AgentCapability } from "@repo/agents";
import { ComposioToolExecutor, composioToolExecutorFromEnv, type ExternalToolExecutor } from "@repo/connections";
import { createGmailCapability, GmailNotConfiguredError, type GmailPort } from "../gmail-capability/gmail-capability";
import type { RunKeys } from "../run-keys/run-keys";
import { hasEmailCommand } from "./commands";
import type { TurnContext } from "./destination";

/** Onde a conversa guarda que o dono ligou o Gmail nela (`agent_conversations.meta`). */
export const GMAIL_META_KEY = "gmailEnabled";

/** O status HTTP do erro do SDK do Composio, que o guarda no proprio erro ou na causa dele. */
function httpStatusOf(error: unknown): number | undefined {
  let current = error as { statusCode?: unknown; status?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const status = current.statusCode ?? current.status;
    if (typeof status === "number") return status;
    current = current.cause as typeof current;
  }
  return undefined;
}

/**
 * O Gmail da execucao com a chave do Composio de quem a pediu (porta `run-keys`); quem nao salvou nenhuma segue no caminho de
 * antes, com a chave do ambiente do worker (ate a #476), que e da instalacao: com `shared: false` ela nao e usada. O que o Composio devolve e o erro dele saem mascarados daqui, antes da
 * conferencia de conteudo e do modelo. So o 401 recusa a chave: 403, limite de pedidos, erro dele e rede sao passageiros ou de
 * permissao de uma ferramenta.
 */
export function personGmailPort(keys: RunKeys, options: { shared?: boolean } = {}): GmailPort {
  let own: ExternalToolExecutor | undefined;
  let shared: ExternalToolExecutor | undefined;
  return {
    async execute(userId, tool, args) {
      const key = await keys.get("composio");
      let port: ExternalToolExecutor | undefined;
      if (key) port = own ??= new ComposioToolExecutor(key);
      else if (options.shared !== false) {
        keys.mask.add(process.env.COMPOSIO_API_KEY ?? "");
        port = shared ??= composioToolExecutorFromEnv();
      }
      if (!port) throw new GmailNotConfiguredError();
      try {
        return keys.mask.deep(await port.execute(userId, tool, args));
      } catch (error) {
        if (key && httpStatusOf(error) === 401) {
          const refusal = await keys.refused("composio");
          if (refusal) throw refusal;
        }
        // Um erro novo, so com a mensagem: o do SDK guarda o pedido e a resposta por dentro.
        throw new Error(keys.mask.text(error instanceof Error ? error.message : String(error)));
      }
    },
  };
}

/**
 * A capability do Gmail do turno: so nas conversas em que o dono ligou o acesso com `/email` (a escolha fica na conversa, os
 * turnos seguintes a mantem). Conversa sem a escolha, e execucao sem conversa, nao ganham o Gmail. O agente geral e o modo
 * modelo do pi a montam daqui; a execucao agendada nao.
 */
export async function gmailCapabilities(ctx: TurnContext, port: GmailPort = personGmailPort(ctx.keys)): Promise<AgentCapability[]> {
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
