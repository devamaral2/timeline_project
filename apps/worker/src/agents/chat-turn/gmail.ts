import type { AgentCapability } from "@repo/agents";
import { ComposioToolExecutor, composioHttpStatus, type ExternalToolExecutor } from "@repo/connections";
import { createGmailCapability, GmailNotConfiguredError, type GmailPort } from "../gmail-capability/gmail-capability";
import type { RunKeys } from "../run-keys/run-keys";
import { hasEmailCommand } from "./commands";
import type { TurnContext } from "./destination";

/** Onde a conversa guarda que o dono ligou o Gmail nela (`agent_conversations.meta`). */
export const GMAIL_META_KEY = "gmailEnabled";

/**
 * O Gmail da execucao com a chave do Composio de quem a pediu (porta `run-keys`): sem ela, a ferramenta diz que o Composio nao
 * esta configurado para a pessoa, e nenhuma outra chave a substitui. O que o Composio devolve e o erro dele saem mascarados
 * daqui, antes da conferencia de conteudo e do modelo. So o 401 recusa a chave: 403, limite de pedidos, erro dele e rede sao
 * passageiros ou de permissao de uma ferramenta.
 */
export function personGmailPort(keys: RunKeys): GmailPort {
  let own: ExternalToolExecutor | undefined;
  return {
    async execute(userId, tool, args) {
      const key = await keys.get("composio");
      if (!key) throw new GmailNotConfiguredError();
      own ??= new ComposioToolExecutor(key, "gmail");
      try {
        return keys.mask.deep(await own.execute(userId, tool, args));
      } catch (error) {
        if (composioHttpStatus(error) === 401) {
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
 * O turno e de uma conversa com o Gmail, ou a liga agora? So le, sem gravar a marca: vale antes de haver destino. O que se leu de
 * um e-mail nao pode sair do app no lugar de uma tarefa, entao nela o dominio vem sem a busca no mapa (`withoutPlaces`).
 */
export async function touchesGmail({ store, run, turn }: Pick<TurnContext, "store" | "run" | "turn">): Promise<boolean> {
  if (!run.conversationId) return false;
  if (hasEmailCommand(turn.text)) return true;
  return (await store.conversations.get(run.conversationId, run.userId))?.meta[GMAIL_META_KEY] === true;
}

/**
 * A conversa usa o Gmail? E o que decide o turno: nela nao ha web, busca nem sub-agente, porque o que foi lido volta no historico.
 * O `/email` do texto grava a marca aqui, na primeira pergunta do destino, antes de o agente rodar e de qualquer e-mail ser lido: o
 * que vier depois (o modelo caindo, o worker morrendo) ja encontra a conversa marcada. A marca nao se desliga. Execucao sem
 * conversa nunca usa o Gmail.
 */
export async function usesGmail(ctx: TurnContext): Promise<boolean> {
  const conversationId = ctx.run.conversationId;
  if (!conversationId) return false;
  const conversation = await ctx.store.conversations.get(conversationId, ctx.run.userId);
  if (!conversation) return false;
  if (conversation.meta[GMAIL_META_KEY] === true) return true;
  if (!hasEmailCommand(ctx.turn.text)) return false;
  return (await ctx.store.conversations.update(conversationId, { meta: { [GMAIL_META_KEY]: true } }, ctx.run.userId)) !== undefined;
}

/**
 * A capability do Gmail do turno: so nas conversas com o Gmail (`usesGmail`). O agente geral e o modo modelo do pi a montam
 * daqui; a execucao agendada nao.
 */
export async function gmailCapabilities(ctx: TurnContext, port: GmailPort = personGmailPort(ctx.keys)): Promise<AgentCapability[]> {
  if (!(await usesGmail(ctx))) return [];
  return [createGmailCapability({ port, store: ctx.store, run: ctx.run, confirmLease: () => ctx.confirmLease() })];
}
