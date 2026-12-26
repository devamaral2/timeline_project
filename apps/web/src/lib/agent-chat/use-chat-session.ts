"use client";

import type { ModelSelection, TaskSituation } from "@repo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalTarget } from "@/lib/machines/local-turn";
import type { ChatAgent } from "./chat-mode-command";
import type {
  AgentChatConversation, AgentChatMessage, AgentChatOther, AgentChatPending, AgentChatTrace, ChatOpenTarget,
} from "./chat-types";
import { resetModelSelection, setModelSelection, useModelSelection } from "./model-selection-store";

/** O que o chat guarda de uma conversa que a tela mostra, e como o mudar (as refs e o estado, que os outros ganchos leem). */
export type ChatSession = ReturnType<typeof useChatSession>;

/** A rota de uma conversa: o agente dela, ou `null` no assistente da agenda. */
export interface ChatConversationRoute {
  mode: ChatAgent | null;
}

/**
 * O estado da conversa da tela: as mensagens, o rastro de cada pedido, o pedido pendente, o modo de agente, a conversa
 * aberta e a fixada. Cada valor tem uma ref (lida por quem roda depois de um `await`) e a forma de o gravar nos dois.
 */
export function useChatSession(onEntitiesChanged: (() => void) | undefined) {
  const disposedRef = useRef(false);
  /** Um comando de modelo liga o modo: as mensagens seguintes vao ao agente ate `/app`, ou ate comecar de novo. */
  const agentModeRef = useRef<ChatAgent | null>(null);
  const [agentMode, setAgentMode] = useState<ChatAgent | null>(null);
  const commitAgentMode = useCallback((next: ChatAgent | null) => {
    agentModeRef.current = next;
    setAgentMode(next);
  }, []);
  /** O que o servidor oferece e a escolha atual: os mesmos em todo campo da pagina, guardados no aparelho. */
  const model = useModelSelection();
  /** O primeiro pedido da conversa: toda mensagem seguinte o manda como `sessionId`. */
  const sessionRef = useRef<string | undefined>(undefined);
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [pending, setPending] = useState<AgentChatPending | null>(null);
  /** A mensagem que a recusa por dado sensivel devolveu, para o campo a mostrar de novo; um objeto novo a cada recusa. */
  const [refused, commitRefused] = useState<{ id: string; sent: string } | null>(null);
  const [traces, setTraces] = useState<AgentChatTrace[]>([]);
  const tracesRef = useRef(traces);
  const messagesRef = useRef(messages);
  const pendingRef = useRef(pending);
  /** As mensagens (ids) cujo pedido o chat está acompanhando agora: a enviada e as recuperadas ao abrir. */
  const followingRef = useRef(new Set<string>());
  /** Enquanto a lista de pedidos abertos é lida, os envios esperam aqui (a mensagem já aparece na conversa). */
  const recoveringRef = useRef(false);
  const deferredRef = useRef<Array<() => void>>([]);
  const onEntitiesChangedRef = useRef(onEntitiesChanged);
  /** Conta as conversas novas: o que um envio comecou antes do "+" nao pertence mais a conversa que esta na tela. */
  const epochRef = useRef(0);
  /** As conversas deixadas que o chat ainda acompanha, so para atualizar a agenda e alimentar a faixa "Em andamento". */
  const backgroundRef = useRef(new Set<string>());
  const [others, setOthers] = useState<AgentChatOther[]>([]);
  /** A tarefa da conversa da tela; `null` até a API aceitar a primeira mensagem (e depois do "+"). */
  const [taskId, setTaskId] = useState<string | null>(null);
  /** A conversa que o chat abriu pelo detalhe da tarefa; `null` na conversa que nasceu aqui. */
  const [conversation, setConversation] = useState<AgentChatConversation | null>(null);
  const conversationRef = useRef<AgentChatConversation | null>(null);
  /**
   * O modelo e da conversa, nao do seletor: o do primeiro turno vale para todos (a API guarda so esse). Aqui fica o que a
   * conversa da tela fixou: o id dela, a rota (`null` e o assistente da agenda) e o modelo (ausente quando o primeiro
   * turno foi sem escolha). O seletor so vale para a primeira mensagem de uma conversa nova.
   */
  const fixedRef = useRef<{ id: string; mode: ChatAgent | null; model?: ModelSelection } | null>(null);
  const [conversationModel, setConversationModel] = useState<ModelSelection | undefined>(undefined);
  /**
   * A conversa da tela, quando ela é com o modelo de um computador da pessoa (ADR 0093): o id dela e o modelo do último turno.
   * Ela continua nele; trocar para um modelo da lista começa outra conversa.
   */
  const localRef = useRef<({ id: string } & LocalTarget) | null>(null);
  /** A rota que a conversa da tela fixou no primeiro turno (`mode: null` e o assistente da agenda); `null` sem conversa. */
  const [conversationRoute, setConversationRoute] = useState<ChatConversationRoute | null>(null);

  /**
   * A escolha da conversa da tela para os proximos turnos (Revisada, Guardada ou nenhuma), lida do servidor a cada vista do
   * pedido; `null` enquanto a conversa nao existe. `reviewSavingRef` segura a leitura enquanto um toque grava, para uma
   * vista atrasada nao desfazer o que a pessoa acabou de escolher.
   */
  const [review, setReview] = useState<TaskSituation | null>(null);
  const reviewRef = useRef<TaskSituation | null>(null);
  const reviewSavingRef = useRef(false);
  const commitReview = useCallback((next: TaskSituation | null) => {
    reviewRef.current = next;
    setReview(next);
  }, []);

  /**
   * O pedido de abrir a conversa num turno e/ou com o foco no campo; a tela o cumpre uma vez e o consome. `turnOfRunRef`
   * guarda, da conversa da tela, a execucao de cada turno (`RequestTurnDto.runId` -> `id`), para um pedido sobre a conversa
   * que ja esta aberta achar o turno sem reler.
   */
  const [openTarget, setOpenTarget] = useState<ChatOpenTarget | null>(null);
  const openNonceRef = useRef(0);
  const turnOfRunRef = useRef(new Map<string, string>());
  const requestOpenTarget = useCallback((turnId: string | null, focus: boolean) => {
    openNonceRef.current += 1;
    setOpenTarget({ turnId, focus, nonce: openNonceRef.current });
  }, []);
  const consumeOpenTarget = useCallback(() => setOpenTarget(null), []);

  useEffect(() => {
    onEntitiesChangedRef.current = onEntitiesChanged;
  }, [onEntitiesChanged]);

  const commitMessages = useCallback((update: (current: AgentChatMessage[]) => AgentChatMessage[]) => {
    messagesRef.current = update(messagesRef.current);
    setMessages(messagesRef.current);
  }, []);

  const commitTraces = useCallback((update: (current: AgentChatTrace[]) => AgentChatTrace[]) => {
    tracesRef.current = update(tracesRef.current);
    setTraces(tracesRef.current);
  }, []);

  /** Abre o rastro do pedido ou atualiza o que ja existe. */
  const showTrace = useCallback(
    (next: AgentChatTrace) => {
      commitTraces((current) =>
        current.some((entry) => entry.id === next.id)
          ? current.map((entry) => (entry.id === next.id ? next : entry))
          : [...current, next]);
    },
    [commitTraces],
  );

  const commitConversation = useCallback((next: AgentChatConversation | null) => {
    conversationRef.current = next;
    setConversation(next);
  }, []);

  /**
   * A conversa da tela e o modelo que o servidor guardou nela. Trocar o modelo numa conversa a atualiza dali em diante
   * sem mexer no padrão da pessoa, e o seletor mostra o da conversa aberta (ou o padrão, numa conversa sem escolha).
   */
  const rememberConversation = useCallback((id: string, mode: ChatAgent | null, model: ModelSelection | undefined) => {
    setTaskId(id);
    if (fixedRef.current?.id === id) {
      if (mode === fixedRef.current.mode && model === undefined) return;
      fixedRef.current = { id, mode, ...(model ? { model } : {}) };
      setConversationModel(model);
      if (model) setModelSelection(model);
      else resetModelSelection();
      return;
    }
    fixedRef.current = { id, mode, ...(model ? { model } : {}) };
    setConversationModel(model);
    setConversationRoute({ mode });
    if (model) setModelSelection(model);
    else resetModelSelection();
  }, []);

  /** A conversa fixada, se a mensagem de `mode` a continua (na mesma rota); senao ela abre outra, com o seletor. */
  const fixedFor = useCallback((mode: ChatAgent | null) => {
    const fixed = fixedRef.current;
    return fixed && fixed.id === sessionRef.current && fixed.mode === mode ? fixed : null;
  }, []);

  const commitPending = useCallback((next: AgentChatPending | null) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      backgroundRef.current.clear();
      commitPending(null);
    };
  }, [commitPending]);

  return {
    disposedRef, agentModeRef, agentMode, commitAgentMode, model, sessionRef,
    messages, messagesRef, commitMessages, setMessages,
    pending, pendingRef, commitPending,
    refused, commitRefused,
    traces, tracesRef, commitTraces, setTraces, showTrace,
    followingRef, recoveringRef, deferredRef, onEntitiesChangedRef, epochRef, backgroundRef,
    others, setOthers,
    conversation, conversationRef, commitConversation, taskId, setTaskId,
    review, reviewRef, reviewSavingRef, commitReview,
    fixedRef, localRef, conversationModel, setConversationModel, conversationRoute, setConversationRoute, rememberConversation, fixedFor,
    openTarget, requestOpenTarget, consumeOpenTarget, turnOfRunRef,
  };
}
