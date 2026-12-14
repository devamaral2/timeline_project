import type { AgentCapability } from "@repo/agents";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { createAskUserCapability } from "./ask-user/ask-user";
import { createConversationActionsCapability } from "./conversation-actions/conversation-actions";
import type { TurnContext } from "./destination";

/**
 * As capabilities do turno de conversa que NAO sao da capability de dominio (as ferramentas da conversa, a tarefa agendada...):
 * o agente geral, a escrita e o modo modelo as montam daqui, uma lista so (`capabilities: [..., ...chatCapabilities(ctx)]` e
 * `active: [..., ...chatCapabilities(ctx).map(c => c.name)]`). Uma capability nova do chat entra nesta lista, e nao em cada destino.
 * Algumas dependem do turno (a conversa da execucao): sem o que precisam, nao entram.
 */
export function chatCapabilities(ctx: TurnContext, options: { scheduling?: boolean } = {}): AgentCapability[] {
  const conversationActions = createConversationActionsCapability({
    store: ctx.store,
    projects: new SqliteProjectQuery(ctx.domain.database),
    run: ctx.run,
  });
  // A escrita de entidades cria series (recorrencia do usuario), nao tarefas agendadas do agente: la a ferramenta de agendar confundiria as duas.
  const scheduling = options.scheduling === false ? [] : [ctx.scheduling.capability()];
  // O agente pergunta (`ask_user`): so o turno de uma conversa tem para quem; a execucao agendada e as outras nunca a montam.
  const askUser = createAskUserCapability({ store: ctx.store, run: ctx.run });
  return [...scheduling, ...(conversationActions ? [conversationActions] : []), ...(askUser ? [askUser] : [])];
}
