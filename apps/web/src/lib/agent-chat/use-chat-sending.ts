"use client";

import type { ModelOptionsDto, ModelProvider, ModelSelection, RequestDto, RequestScreenContext } from "@repo/contracts";
import { useCallback } from "react";
import { HermesOffError, ModelOffError, sendHermesMessage, sendModelMessage, startRequest } from "@/lib/api/requests";
import { operationId } from "@/lib/api/operation-id";
import { requestTranscription } from "@/lib/api/transcription";
import { soleYouTubeVideoLink } from "@/lib/notes/youtube";
import { TRANSCRIPTION_TEXTS } from "@/lib/transcription/texts";
import { startFailureCode } from "./chat-failures";
import { type ChatAgent, parseChatCommand } from "./chat-mode-command";
import {
  HERMES_ENTER_TEXT, HERMES_OFF_TEXT, LEAVE_TEXT, MODEL_OFF_TEXT, modelEnterText, pendingLabelOf,
} from "./chat-texts";
import { isClaudeCode, providerOf, providerOffText } from "./model-selection";
import {
  chooseModelProvider, currentModelOptions, currentModelSelection, loadModelOptions, modelSelectionForRequest,
} from "./model-selection-store";
import type { ChatFollowing } from "./use-chat-following";
import type { ChatSession } from "./use-chat-session";


/**
 * O que a mensagem fora de um modo ja fixou antes de esperar as opcoes: a escolha que decidiu a rota (ausente: sem escolha)
 * e a conversa em que ela foi escrita (ausente: uma nova). O pedido leva as duas, sem ler o seletor nem a conversa da tela
 * de novo: uma conversa aberta durante a espera nao recebe a mensagem.
 */
interface ChosenSelection {
  selection: ModelSelection | undefined;
  session: string | undefined;
}

interface ChatSendingOptions {
  /** Sem usuario (sessao ainda nao respondeu, ou ninguem entrou) nada e enviado. */
  userId: string | undefined;
  context?: RequestScreenContext;
}

/**
 * Enviar uma mensagem: o comando (`/hermes`, `/app`, `/modelo`...) ou o link de video que ela e, ou o pedido que ela
 * abre na API (rota por passos, Hermes ou modelo), e "Tentar de novo" para a que falhou.
 */
export function useChatSending(session: ChatSession, following: ChatFollowing, { userId, context }: ChatSendingOptions) {
  const {
    disposedRef, agentModeRef, sessionRef, followingRef, recoveringRef, deferredRef, epochRef, pendingRef, messagesRef,
    onEntitiesChangedRef, commitAgentMode, commitMessages, commitPending, commitTraces, showTrace, fixedFor, rememberConversation,
  } = session;
  const { fail, followRequest, watchInBackground } = following;

  /**
   * Abre o pedido na API (com o id da mensagem como `clientMessageId` e, depois da primeira, o da primeira
   * mensagem como `sessionId`) e o acompanha ate o fim. O pedido leva a escolha de modelo que o campo mostra: os
   * agentes dos passos rodam com ela. Sem o modo modelo neste ambiente, vai sem escolha.
   */
  const runRequest = useCallback(
    async (id: string, text: string, startEpoch?: number, chosen?: ChosenSelection): Promise<void> => {
      if (!userId) return;
      // A mensagem é da conversa em que foi escrita, mesmo que o envio comece depois de ler as opções.
      const epoch = startEpoch ?? epochRef.current;
      const session = chosen ? chosen.session : sessionRef.current;
      let requestId: string;
      let selection: ModelSelection | undefined;
      try {
        const fixed = chosen ? null : fixedFor(null);
        // Os turnos seguintes levam o modelo da conversa; so a primeira mensagem usa o seletor (ou a escolha ja
        // resolvida por quem decidiu a rota, [chosen]).
        selection = chosen ? chosen.selection : fixed ? fixed.model : await modelSelectionForRequest();
        requestId = await startRequest({
          userId,
          text,
          ...(context ? { context } : {}),
          ...(session ? { sessionId: session } : {}),
          clientMessageId: id,
          ...(selection ? { model: selection } : {}),
        });
      } catch (error) {
        fail(id, startFailureCode(error));
        return;
      }
      // O "+" veio no meio do envio: a conversa já não é a da tela; o chat só a acompanha por trás.
      if (epochRef.current !== epoch) {
        void watchInBackground(requestId, text);
        return;
      }
      // A resposta é o id da conversa (uma tarefa `chat`), o mesmo em toda mensagem: ele é a sessão. Uma sessão que
      // não era conversa (um pedido do Hermes ou do modelo, só de leitura aqui) passa a ser esta.
      sessionRef.current = requestId;
      rememberConversation(requestId, null, selection);

      const processId = `${id}-process`;
      commitMessages((current) => [
        ...current.filter((message) => message.id !== processId),
        { id: processId, role: "process", request: null },
      ]);
      showTrace({ id, request: text, route: "steps", running: true, trace: null });
      commitPending({ id, label: "Realizando processos", requestId });
      await followRequest(id, requestId);
    },
    [commitMessages, commitPending, context, epochRef, fail, fixedFor, followRequest, rememberConversation, sessionRef, showTrace, userId, watchInBackground],
  );

  /**
   * A mensagem que é só um link de vídeo do YouTube: vai direto ao pedido de transcrição (spec #39), antes do agente
   * de roteamento, sem gastar modelo para classificá-la. A resposta diz que o vídeo entrou na fila e leva à Leitura
   * diária. Não abre pedido de chat: não há rastro nem caixa de processo.
   */
  const runTranscription = useCallback(
    async (id: string, url: string): Promise<void> => {
      if (!userId) return;
      commitPending({ id, label: TRANSCRIPTION_TEXTS.chatPending });
      let result: Awaited<ReturnType<typeof requestTranscription>>;
      try {
        result = await requestTranscription(url);
      } catch (error) {
        const code = startFailureCode(error);
        fail(id, code, code === "invalid_input" ? TRANSCRIPTION_TEXTS.invalidLink : undefined);
        return;
      }
      if (disposedRef.current || !followingRef.current.has(id)) return;
      followingRef.current.delete(id);
      if (pendingRef.current?.id === id) commitPending(null);
      commitMessages((current) => [
        ...current,
        {
          id: `${id}-transcription`,
          role: "assistant",
          text: result.created ? TRANSCRIPTION_TEXTS.chatQueued : TRANSCRIPTION_TEXTS.alreadyQueued,
          entities: [{ kind: "task", id: result.taskId, change: "updated", label: TRANSCRIPTION_TEXTS.dailyReading }],
        },
      ]);
      onEntitiesChangedRef.current?.();
    },
    [commitMessages, commitPending, disposedRef, fail, followingRef, onEntitiesChangedRef, pendingRef, userId],
  );

  /**
   * A mensagem a um agente de modo: vira um pedido na rota do agente, com o id da mensagem (reenviar não abre
   * outro) e a sessão; no modo modelo, com a escolha atual de provedor, modelo e esforço. O pedido é acompanhado
   * como os demais: os passos vêm do rastro e a resposta, em `message`. Com o agente desligado a API responde não
   * encontrado: o chat avisa e sai do modo.
   */
  const runAgent = useCallback(
    async (agent: ChatAgent, id: string, text: string, startEpoch?: number, chosen?: ChosenSelection): Promise<void> => {
      if (!userId) return;
      const epoch = startEpoch ?? epochRef.current;
      // A conversa e o modelo dela sao lidos antes de esperar as opcoes: a mensagem fora de um modo ja os traz ([chosen]).
      const session = chosen ? chosen.session : sessionRef.current;
      const fixedModel = chosen ? chosen.selection : fixedFor("model")?.model;
      let request: RequestDto;
      let selection: ModelSelection | undefined;
      try {
        const body = {
          userId,
          text,
          clientMessageId: id,
          ...(session ? { sessionId: session } : {}),
        };
        if (agent === "model") {
          await loadModelOptions();
          // Os turnos seguintes levam o modelo da conversa; so a primeira mensagem usa o seletor.
          selection = fixedModel ?? currentModelSelection();
          if (!selection) throw new ModelOffError();
          request = await sendModelMessage({ ...body, model: selection });
        } else {
          request = await sendHermesMessage(body);
        }
      } catch (error) {
        // O "+" veio no meio do envio: o que falhou era da conversa que ficou para trás.
        if (epochRef.current !== epoch) return;
        if (error instanceof (agent === "model" ? ModelOffError : HermesOffError)) {
          commitAgentMode(null);
          followingRef.current.delete(id);
          commitPending(null);
          const disabledText = agent === "model" ? MODEL_OFF_TEXT : HERMES_OFF_TEXT;
          commitMessages((current) => [...current, { id: `${id}-${agent}`, role: "assistant", text: disabledText, entities: [] }]);
          return;
        }
        fail(id, startFailureCode(error));
        return;
      }
      if (epochRef.current !== epoch) {
        void watchInBackground(request.id, text);
        return;
      }
      // A resposta é a conversa (uma tarefa `chat`) em que a mensagem entrou: a mesma, se a rota é a dela, ou uma nova,
      // se a mensagem é de outra rota (a rota é a do primeiro turno). Ela é a sessão das mensagens seguintes.
      sessionRef.current = request.id;
      rememberConversation(request.id, agent, agent === "model" ? request.model ?? selection : undefined);

      showTrace({ id, request: text, route: agent, running: true, trace: null });
      const label = pendingLabelOf(agent, request.model ?? currentModelSelection(), currentModelOptions());
      commitPending({ id, label, requestId: request.id });
      await followRequest(id, request.id);
    },
    [commitAgentMode, commitMessages, commitPending, epochRef, fail, fixedFor, followRequest, followingRef, rememberConversation, sessionRef, showTrace, userId, watchInBackground],
  );

  /**
   * `/modelo`, `/claude`, `/openai` ou `/openrouter`: le as opcoes do servidor, escolhe o provedor do comando (se ele
   * tem chave aqui), liga o modo e, havendo mensagem depois do comando, a envia. Sem provedor com chave o chat avisa
   * e fica fora do modo; com o provedor do comando desligado, avisa e deixa o modo como estava.
   */
  const enterModelMode = useCallback(
    async (id: string, provider: ModelProvider | null, text: string | null): Promise<void> => {
      let options: ModelOptionsDto;
      try {
        // Quem pede o modo quer saber agora se ele existe: sem opcoes lidas, pergunta de novo ao servidor.
        options = await loadModelOptions(currentModelOptions() === null);
      } catch (error) {
        if (error instanceof ModelOffError) {
          commitAgentMode(null);
          followingRef.current.delete(id);
          commitPending(null);
          commitMessages((current) => [...current, { id: `${id}-notice`, role: "assistant", text: MODEL_OFF_TEXT, entities: [] }]);
          return;
        }
        fail(id, startFailureCode(error));
        return;
      }
      if (disposedRef.current || !followingRef.current.has(id)) return;
      if (provider && !providerOf(options, provider)) {
        followingRef.current.delete(id);
        commitPending(null);
        commitMessages((current) => [...current, { id: `${id}-notice`, role: "assistant", text: providerOffText(provider), entities: [] }]);
        return;
      }
      const chosen = provider ? chooseModelProvider(provider) : currentModelSelection();
      commitAgentMode("model");
      if (text === null) {
        followingRef.current.delete(id);
        commitPending(null);
        commitMessages((current) => [
          ...current,
          { id: `${id}-notice`, role: "assistant", text: chosen ? modelEnterText(options, chosen) : MODEL_OFF_TEXT, entities: [] },
        ]);
        return;
      }
      await runAgent("model", id, text);
    },
    [commitAgentMode, commitMessages, commitPending, disposedRef, fail, followingRef, runAgent],
  );

  /**
   * A mensagem fora de um modo: com a assinatura do Claude escolhida (ADR 0037) ela vai ao Claude Code pela rota do
   * modelo, porque o assistente da agenda não roda nele; senão, ao assistente. A conversa que já era do assistente segue
   * nele. A escolha é lida depois das opções: a primeira mensagem pode sair antes de o campo as ter lido. Uma só escolha
   * decide a rota e vai no pedido: a da conversa do modelo (deixada com `/app`) ou, numa nova, a do seletor.
   */
  const sendOutsideMode = useCallback(
    async (id: string, text: string, epoch: number): Promise<void> => {
      if (fixedFor(null)) {
        await runRequest(id, text, epoch);
        return;
      }
      // A conversa em que a mensagem foi escrita: a que abrir enquanto as opcoes sao lidas nao a recebe.
      const session = sessionRef.current;
      const fixedModel = fixedFor("model")?.model;
      const chosen: ChosenSelection = { selection: fixedModel ?? (await modelSelectionForRequest()), session };
      if (isClaudeCode(chosen.selection)) await runAgent("model", id, text, epoch, chosen);
      else await runRequest(id, text, epoch, chosen);
    },
    [fixedFor, runAgent, runRequest, sessionRef],
  );

  /** Envia uma mensagem com o id dado (o da mensagem nova, ou o de uma mensagem que falhou ao ser reenviada). */
  const dispatch = useCallback(
    (text: string, id: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed || !userId || pendingRef.current) return false;

      const command = parseChatCommand(trimmed);
      const notice = (text: string) => ({ id: `${id}-notice`, role: "assistant" as const, text, entities: [] });

      // `/hermes` sozinho so liga o modo; `/app` o desliga. Nenhum dos dois vai ao servidor.
      if (command?.kind === "leave" && agentModeRef.current) {
        commitAgentMode(null);
        commitMessages((current) => [...current, { id, role: "user", text: trimmed }, notice(LEAVE_TEXT)]);
        return true;
      }
      if (command?.kind === "agent" && command.agent === "hermes" && command.text === null) {
        commitAgentMode("hermes");
        commitMessages((current) => [...current, { id, role: "user", text: trimmed }, notice(HERMES_ENTER_TEXT)]);
        return true;
      }
      if (command?.kind === "agent" && command.agent === "hermes") commitAgentMode("hermes");

      commitMessages((current) => [...current, { id, role: "user", text: trimmed }]);
      followingRef.current.add(id);
      commitPending({ id });
      const agent = agentModeRef.current;
      // Em qualquer modo: o link sozinho é um pedido de transcrição, não uma conversa com o agente.
      const videoLink = command ? null : soleYouTubeVideoLink(trimmed);
      const epoch = epochRef.current;
      const run = () => {
        // O "+" veio enquanto a lista de pedidos abertos era lida: a mensagem era da conversa que a tela deixou.
        if (epochRef.current !== epoch) return;
        if (videoLink) void runTranscription(id, videoLink);
        else if (command?.kind === "agent" && command.agent === "model") void enterModelMode(id, command.provider, command.text);
        else if (command?.kind === "agent") void runAgent("hermes", id, command.text ?? trimmed);
        else if (agent) void runAgent(agent, id, trimmed);
        else void sendOutsideMode(id, trimmed, epoch);
      };
      if (recoveringRef.current) deferredRef.current.push(run);
      else run();
      return true;
    },
    [agentModeRef, commitAgentMode, commitMessages, commitPending, deferredRef, enterModelMode, epochRef, followingRef, pendingRef, recoveringRef, runAgent, runTranscription, sendOutsideMode, userId],
  );

  const send = useCallback((text: string) => dispatch(text, operationId()), [dispatch]);

  /** Tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id, se a falha foi de rede). */
  const retry = useCallback(
    (errorId: string) => {
      const error = messagesRef.current.find((message) => message.id === errorId);
      if (error?.role !== "error" || pendingRef.current) return;
      const { messageId, reuseMessageId, retryText } = error;
      commitMessages((current) =>
        current.filter((message) =>
          message.id !== errorId && message.id !== messageId && message.id !== `${messageId}-process` && message.id !== `${messageId}-steps`));
      commitTraces((current) => current.filter((entry) => entry.id !== messageId));
      dispatch(retryText, reuseMessageId ? messageId : operationId());
    },
    [commitMessages, commitTraces, dispatch, messagesRef, pendingRef],
  );

  return { send, retry };
}
