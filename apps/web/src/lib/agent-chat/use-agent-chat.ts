"use client";

import type { RequestScreenContext } from "@repo/contracts";
import { useChatConversation } from "./use-chat-conversation";
import { useChatFollowing } from "./use-chat-following";
import { useChatSending } from "./use-chat-sending";
import { useChatSession } from "./use-chat-session";

export type {
  AgentChatConversation, AgentChatEntityRef, AgentChatMessage, AgentChatOther, AgentChatPending, AgentChatTrace, AgentTraceView,
  ChatOpenOptions, ChatOpenTarget,
} from "./chat-types";
export type { ChatFailureCode } from "./chat-failures";
export { agentEndLabel, agentEndText, agentFailureText, endCode, failedRequestText, startFailureCode, startFailureText } from "./chat-failures";

interface UseAgentChatOptions {
  /** Sem usuario (sessao ainda nao respondeu, ou ninguem entrou) nada e enviado. */
  userId: string | undefined;
  context?: RequestScreenContext;
  /** Chamado quando uma resposta mexeu em registros — ou pode ter mexido. */
  onEntitiesChanged?: () => void;
  /** Intervalo entre consultas do pedido (por passos ou do modelo); os testes o encurtam. */
  processPollMs?: number;
}

/**
 * A conversa da agenda. Cada mensagem vira um pedido na API (rota por passos) ou, com um comando de modelo
 * (`/modelo`, `/claude`, `/openai`, `/openrouter`), vai ao modelo escolhido (ADR 0019). O historico e so do que esta na tela: nada e recarregado do servidor.
 *
 * A escolha de provedor, modelo e esforco e a da pagina (`model-selection-store`): o campo a mostra sempre e ela vai
 * em todo pedido que usa modelo, o da rota por passos e o do modo modelo.
 *
 * Este arquivo so monta o gancho: o estado fica em `use-chat-session`, o acompanhamento do pedido em `use-chat-following`,
 * o envio em `use-chat-sending` e a conversa da tela (deixar, abrir, recuperar) em `use-chat-conversation`.
 */
export function useAgentChat({
  userId,
  context,
  onEntitiesChanged,
  processPollMs = 1000,
}: UseAgentChatOptions) {
  const session = useChatSession(onEntitiesChanged);
  const following = useChatFollowing(session, processPollMs);
  const { openConversation, startNewConversation, recover, toggleReview, followContinuation } = useChatConversation(session, following, userId);
  const { send, answer, retry } = useChatSending(session, following, { userId, context, openConversation });

  return {
    messages: session.messages,
    pending: session.pending,
    /** O rastro de cada pedido da conversa, para a aba "Processo". */
    traces: session.traces,
    /** As outras conversas com turno rodando (as que o "+" deixou): a faixa "Em andamento" do chat. */
    others: session.others,
    /** A conversa da tela (o id que a API respondeu), para a conversa da tela abrir no detalhe; `null` enquanto ela não existe. */
    taskId: session.taskId,
    /** A conversa aberta pelo detalhe da tarefa, ou `null`. */
    conversation: session.conversation,
    /**
     * O chat local (ADR 0032) so se le: o campo de mensagem fica desligado e so a situacao muda. A conversa com o modelo de um
     * computador ligado (ADR 0093) continua pelo web: so ela sai daqui.
     */
    readOnly: session.conversation?.local === true && session.conversation.machine === undefined,
    localResponder: session.conversation?.responder,
    openConversation,
    /** O que a tela cumpre uma vez depois de abrir a conversa (rolar ate o turno e destaca-lo, focar o campo), ou `null`. */
    openTarget: session.openTarget,
    /** A tela cumpriu o `openTarget`: tira-o, para o destaque e o foco valerem uma vez so. */
    consumeOpenTarget: session.consumeOpenTarget,
    /** A escolha da conversa para os proximos turnos (Revisada, Guardada ou nenhuma), ou `null` sem conversa. */
    review: session.review,
    /** Toque em Revisada ou Guardada: liga, ou desliga os dois se ja estava ligado. */
    toggleReview,
    /** O modelo que a conversa da tela fixou no primeiro turno (o seletor so vale para a primeira mensagem), ou `undefined`. */
    conversationModel: session.conversationModel,
    conversationRoute: session.conversationRoute,
    ready: Boolean(userId),
    /** Quem esta no chat; `null` sem sessao. O que se le por conta (os comandos do Claude Code) usa este id. */
    userId: userId ?? null,
    recover,
    /** O agente que recebe as mensagens (o modelo, com `/modelo`, `/claude`...), ou `null` no assistente da agenda (`/app`). */
    agentMode: session.agentMode,
    /**
     * A escolha de modelo do campo: o que o servidor oferece, a escolha atual e como trocá-la (cada troca vale já,
     * fica no aparelho e vai no próximo pedido, no assistente da agenda e no modo modelo).
     */
    model: session.model,
    send,
    /** Toca numa opção da pergunta do Roteador. */
    answer,
    retry,
    /** A mensagem que a recusa por dado sensivel devolveu (ela nao foi aceita): o campo a mostra de novo. */
    refused: session.refused,
    cancel: following.cancel,
    /** Os pedidos de aprovacao desta execucao foram decididos: espera e mostra o turno que continua a conversa. */
    followContinuation,
    startNewConversation,
  };
}
