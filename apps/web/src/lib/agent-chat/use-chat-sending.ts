"use client";

import type { AnswerToInput, ModelOptionsDto, ModelProvider, ModelSelection, RequestDto, RequestScreenContext } from "@repo/contracts";
import { useCallback } from "react";
import { ApiRequestError } from "@/lib/api/client-request";
import { sendMachineTurn } from "@/lib/api/machines";
import { ModelOffError, sendModelMessage, startRequest } from "@/lib/api/requests";
import { type LocalTarget, localSendFailureText } from "@/lib/machines/local-turn";
import { operationId } from "@/lib/api/operation-id";
import { requestTranscription } from "@/lib/api/transcription";
import { soleYouTubeVideoLink } from "@/lib/notes/youtube";
import { TRANSCRIPTION_TEXTS } from "@/lib/transcription/texts";
import { refusalText, startFailureCode } from "./chat-failures";
import { REPLY_TEXTS, withoutUnsentAnswers } from "./chat-replies";
import { type ChatAgent, parseChatCommand } from "./chat-mode-command";
import {
  LEAVE_TEXT, modelEnterText, pendingLabelOf,
} from "./chat-texts";
import { chatOffText } from "@/lib/providers/free-usage";
import { isClaudeCode, connectionsOf, providerOffText } from "./model-selection";
import {
  chooseLocalModel, chooseModelProvider, clearLocalModel, currentFreeUsage, currentLocalChoice, currentModelOptions, currentModelSelection, loadModelOptions,
  modelSelectionForRequest,
} from "./model-selection-store";
import type { ChatOpenOptions } from "./chat-types";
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

/** Vai no pedido quando a pessoa leu o aviso de dado sensivel e enviou mesmo assim. */
type SensitiveConsent = { allowSensitive?: true };

interface ChatSendingOptions {
  /** Sem usuario (sessao ainda nao respondeu, ou ninguem entrou) nada e enviado. */
  userId: string | undefined;
  context?: RequestScreenContext;
  openConversation: (id: string, options?: ChatOpenOptions) => Promise<void>;
}

/**
 * Enviar uma mensagem: o comando (`/app`, `/modelo`...) ou o link de video que ela e, ou o pedido que ela
 * abre na API (rota por passos ou modelo), e "Tentar de novo" para a que falhou.
 */
export function useChatSending(session: ChatSession, following: ChatFollowing, { userId, context, openConversation }: ChatSendingOptions) {
  const {
    disposedRef, agentModeRef, sessionRef, localRef, fixedRef, followingRef, recoveringRef, deferredRef, epochRef, pendingRef, messagesRef,
    onEntitiesChangedRef, commitAgentMode, commitConversation, commitMessages, commitPending, commitTraces, showTrace, fixedFor,
    rememberConversation,
  } = session;
  const { fail, followRequest, watchInBackground } = following;

  /** O aviso que a pessoa aceitou fica na mensagem dela: todo caminho de envio o le daqui. */
  const consentOf = useCallback(
    (id: string): SensitiveConsent => {
      const message = messagesRef.current.find((item) => item.id === id);
      return message?.role === "user" && message.allowSensitive ? { allowSensitive: true } : {};
    },
    [messagesRef],
  );

  /**
   * A pergunta foi respondida em outro lugar: a conversa e relida, para mostrar o que foi escolhido, e o chat diz o que
   * houve. A tentativa nao vira turno.
   */
  const reloadAnswered = useCallback(
    async (id: string, conversation: string): Promise<void> => {
      followingRef.current.delete(id);
      if (pendingRef.current?.id === id) commitPending(null);
      commitMessages((current) => current.filter((message) => message.id !== id));
      await openConversation(conversation, { reload: true });
      if (disposedRef.current || sessionRef.current !== conversation) return;
      commitMessages((current) => [
        ...current,
        { id: `${id}-error`, role: "error", text: REPLY_TEXTS.answered, retryText: "", messageId: id, reuseMessageId: false, failureCode: "conflict" },
      ]);
    },
    [commitMessages, commitPending, disposedRef, followingRef, openConversation, pendingRef, sessionRef],
  );

  /**
   * Abre o pedido na API (com o id da mensagem como `clientMessageId` e, depois da primeira, o da primeira
   * mensagem como `sessionId`) e o acompanha ate o fim. O pedido leva a escolha de modelo que o campo mostra: os
   * agentes dos passos rodam com ela. Sem o modo modelo neste ambiente, vai sem escolha.
   */
  const runRequest = useCallback(
    async (id: string, text: string, startEpoch?: number, chosen?: ChosenSelection, answerTo?: AnswerToInput): Promise<void> => {
      if (!userId) return;
      // A mensagem é da conversa em que foi escrita, mesmo que o envio comece depois de ler as opções.
      const epoch = startEpoch ?? epochRef.current;
      const session = chosen ? chosen.session : sessionRef.current;
      const consent = consentOf(id);
      let requestId: string;
      let selection: ModelSelection | undefined;
      try {
        // O seletor mostra o modelo da conversa (ou o padrão numa conversa nova); a escolha resolvida por quem decidiu
        // a rota ([chosen]) vale sem reler o seletor. Trocar o modelo numa conversa a muda dali em diante.
        selection = chosen ? chosen.selection : await modelSelectionForRequest();
        requestId = await startRequest({
          userId,
          text,
          ...(context ? { context } : {}),
          ...(session ? { sessionId: session } : {}),
          clientMessageId: id,
          ...(selection ? { model: selection } : {}),
          ...(answerTo ? { answerTo } : {}),
          ...consent,
        });
      } catch (error) {
        const refused = answerTo && error instanceof ApiRequestError ? error.kind : undefined;
        if (refused === "conflict" && session) {
          if (epochRef.current === epoch) await reloadAnswered(id, session);
        } else if (refused === "not_found") {
          fail(id, "invalid_input", REPLY_TEXTS.questionGone, true);
        } else {
          fail(id, startFailureCode(error), refusalText(error));
        }
        return;
      }
      // O "+" veio no meio do envio: a conversa já não é a da tela; o chat só a acompanha por trás.
      if (epochRef.current !== epoch) {
        void watchInBackground(requestId, text);
        return;
      }
      // A resposta é o id da conversa (uma tarefa `chat`), o mesmo em toda mensagem: ele é a sessão. Uma sessão que
      // não era conversa (um pedido do modelo, só de leitura aqui) passa a ser esta.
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
    [commitMessages, commitPending, consentOf, context, epochRef, fail, followRequest, reloadAnswered, rememberConversation, sessionRef, showTrace, userId, watchInBackground],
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
        fail(id, code, code === "invalid_input" ? TRANSCRIPTION_TEXTS.invalidLink : refusalText(error));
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
   * A mensagem a um modelo do computador da pessoa: a API abre a conversa e o turno e entrega a ordem ao app do computador, que
   * roda o modelo la; daqui em diante o turno e acompanhado como os demais, com o texto parcial aparecendo aos poucos. So texto:
   * nada alem da mensagem vai ao computador. A conversa so continua no computador que a comecou.
   */
  const runLocal = useCallback(
    async (id: string, text: string, target: LocalTarget, startEpoch?: number): Promise<void> => {
      if (!userId) return;
      const epoch = startEpoch ?? epochRef.current;
      const continuing = localRef.current && localRef.current.id === sessionRef.current ? localRef.current.id : undefined;
      let requestId: string;
      try {
        requestId = (
          await sendMachineTurn(target.machineId, {
            id,
            modelId: target.modelId,
            message: text,
            ...(continuing ? { sessionId: continuing } : {}),
            ...consentOf(id),
          })
        ).requestId;
      } catch (error) {
        if (epochRef.current !== epoch) return;
        fail(id, startFailureCode(error), localSendFailureText(error) ?? refusalText(error));
        return;
      }
      if (epochRef.current !== epoch) {
        void watchInBackground(requestId, text);
        return;
      }
      sessionRef.current = requestId;
      rememberConversation(requestId, null, undefined);
      localRef.current = { id: requestId, ...target };
      // A conversa abre aqui como a de um computador ligado: o campo segue ligado, e o seletor mostra o modelo.
      commitConversation({ id: requestId, title: text.slice(0, 60), local: true, machine: { id: target.machineId } });
      chooseLocalModel(target);

      showTrace({ id, request: text, route: "local", running: true, trace: null });
      commitPending({ id, label: `${target.name} respondendo no seu computador`, requestId });
      await followRequest(id, requestId);
    },
    [commitConversation, commitPending, consentOf, epochRef, fail, followRequest, localRef, rememberConversation, sessionRef, showTrace, userId, watchInBackground],
  );

  /**
   * A conversa com o modelo de um computador (ADR 0093) so continua nele: a mensagem a um modelo da lista abre outra, e a da
   * tela fica como estava. Se o envio falhar, "Tentar de novo" tambem parte da conversa nova.
   */
  const leaveComputer = useCallback((): boolean => {
    if (localRef.current === null || localRef.current.id !== sessionRef.current) return false;
    localRef.current = null;
    sessionRef.current = undefined;
    fixedRef.current = null;
    commitConversation(null);
    return true;
  }, [commitConversation, fixedRef, localRef, sessionRef]);

  /**
   * A mensagem ao agente do modo modelo: vira um pedido na rota do modelo, com o id da mensagem (reenviar não abre
   * outro), a sessão e a escolha atual de provedor, modelo e esforço. O pedido é acompanhado como os demais: os
   * passos vêm do rastro e a resposta, em `message`. Com o modo desligado a API responde não encontrado: o chat
   * avisa e sai do modo.
   */
  const runAgent = useCallback(
    async (agent: ChatAgent, id: string, text: string, startEpoch?: number, chosen?: ChosenSelection): Promise<void> => {
      if (!userId) return;
      const epoch = startEpoch ?? epochRef.current;
      if (!chosen) leaveComputer();
      // A conversa e o modelo dela sao lidos antes de esperar as opcoes: a mensagem fora de um modo ja os traz ([chosen]).
      const session = chosen ? chosen.session : sessionRef.current;
      let request: RequestDto;
      let selection: ModelSelection | undefined;
      try {
        const body = {
          userId,
          text,
          clientMessageId: id,
          ...(session ? { sessionId: session } : {}),
          ...consentOf(id),
        };
        await loadModelOptions();
        // O seletor mostra o modelo da conversa; trocar o modelo numa conversa a muda dali em diante.
        selection = chosen ? chosen.selection : currentModelSelection();
        if (!selection) throw new ModelOffError();
        request = await sendModelMessage({ ...body, model: selection });
      } catch (error) {
        // O "+" veio no meio do envio: o que falhou era da conversa que ficou para trás.
        if (epochRef.current !== epoch) return;
        if (error instanceof ModelOffError) {
          commitAgentMode(null);
          followingRef.current.delete(id);
          commitPending(null);
          commitMessages((current) => [...current, { id: `${id}-${agent}`, role: "assistant", text: chatOffText(currentFreeUsage()), entities: [] }]);
          return;
        }
        fail(id, startFailureCode(error), refusalText(error));
        return;
      }
      if (epochRef.current !== epoch) {
        void watchInBackground(request.id, text);
        return;
      }
      // A resposta é a conversa (uma tarefa `chat`) em que a mensagem entrou: a mesma, se a rota é a dela, ou uma nova,
      // se a mensagem é de outra rota (a rota é a do primeiro turno). Ela é a sessão das mensagens seguintes.
      sessionRef.current = request.id;
      rememberConversation(request.id, agent, request.model ?? selection);

      showTrace({ id, request: text, route: agent, running: true, trace: null });
      const label = pendingLabelOf(agent, request.model ?? currentModelSelection(), currentModelOptions());
      commitPending({ id, label, requestId: request.id });
      await followRequest(id, request.id);
    },
    [commitAgentMode, commitMessages, commitPending, consentOf, epochRef, fail, followRequest, followingRef, leaveComputer, rememberConversation, sessionRef, showTrace, userId, watchInBackground],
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
          commitMessages((current) => [...current, { id: `${id}-notice`, role: "assistant", text: chatOffText(currentFreeUsage()), entities: [] }]);
          return;
        }
        fail(id, startFailureCode(error));
        return;
      }
      if (disposedRef.current || !followingRef.current.has(id)) return;
      if (provider && connectionsOf(options, provider).length === 0) {
        followingRef.current.delete(id);
        commitPending(null);
        commitMessages((current) => [...current, { id: `${id}-notice`, role: "assistant", text: providerOffText(provider), entities: [] }]);
        return;
      }
      // O modo e dos modelos da lista: o do computador, se era o escolhido, deixa de ser.
      clearLocalModel();
      const chosen = provider ? chooseModelProvider(provider) : currentModelSelection();
      commitAgentMode("model");
      if (text === null) {
        followingRef.current.delete(id);
        commitPending(null);
        commitMessages((current) => [
          ...current,
          { id: `${id}-notice`, role: "assistant", text: chosen ? modelEnterText(options, chosen) : chatOffText(currentFreeUsage()), entities: [] },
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
      if (!leaveComputer() && fixedFor(null)) {
        await runRequest(id, text, epoch);
        return;
      }
      // A conversa em que a mensagem foi escrita: a que abrir enquanto as opcoes sao lidas nao a recebe.
      const session = sessionRef.current;
      const chosen: ChosenSelection = { selection: await modelSelectionForRequest(), session };
      if (isClaudeCode(chosen.selection)) await runAgent("model", id, text, epoch, chosen);
      else await runRequest(id, text, epoch, chosen);
    },
    [fixedFor, leaveComputer, runAgent, runRequest, sessionRef],
  );

  /**
   * Envia uma mensagem com o id dado (o da mensagem nova, ou o de uma mensagem que falhou ao ser reenviada). Com `answerTo`,
   * ela e a opcao tocada de uma pergunta do Roteador: o texto nao e lido como comando nem como link.
   */
  const dispatch = useCallback(
    (text: string, id: string, answerTo?: AnswerToInput, allowSensitive = false): boolean => {
      const trimmed = text.trim();
      if (!trimmed || !userId || pendingRef.current) return false;

      const command = answerTo ? null : parseChatCommand(trimmed);
      const notice = (text: string) => ({ id: `${id}-notice`, role: "assistant" as const, text, entities: [] });

      // `/app` desliga o modo e nao vai ao servidor.
      if (command?.kind === "leave" && agentModeRef.current) {
        commitAgentMode(null);
        commitMessages((current) => [...current, { id, role: "user", text: trimmed }, notice(LEAVE_TEXT)]);
        return true;
      }

      commitMessages((current) => [
        ...(answerTo ? withoutUnsentAnswers(current, answerTo.runId) : current),
        { id, role: "user", text: trimmed, ...(answerTo ? { answerTo } : {}), ...(allowSensitive ? { allowSensitive: true as const } : {}) },
      ]);
      followingRef.current.add(id);
      commitPending({ id });
      const agent = agentModeRef.current;
      // Em qualquer modo: o link sozinho é um pedido de transcrição, não uma conversa com o agente.
      const videoLink = command || answerTo ? null : soleYouTubeVideoLink(trimmed);
      const epoch = epochRef.current;
      const run = () => {
        // O "+" veio enquanto a lista de pedidos abertos era lida: a mensagem era da conversa que a tela deixou.
        if (epochRef.current !== epoch) return;
        if (answerTo) void runRequest(id, trimmed, epoch, undefined, answerTo);
        else if (videoLink) void runTranscription(id, videoLink);
        else if (command?.kind === "agent") void enterModelMode(id, command.provider, command.text);
        else if (!command && currentLocalChoice()) void runLocal(id, trimmed, currentLocalChoice() as LocalTarget, epoch);
        else if (agent) void runAgent(agent, id, trimmed);
        else void sendOutsideMode(id, trimmed, epoch);
      };
      if (recoveringRef.current) deferredRef.current.push(run);
      else run();
      return true;
    },
    [agentModeRef, commitAgentMode, commitMessages, commitPending, deferredRef, enterModelMode, epochRef, followingRef, pendingRef, recoveringRef, runAgent, runLocal, runRequest, runTranscription, sendOutsideMode, userId],
  );

  const send = useCallback((text: string) => dispatch(text, operationId()), [dispatch]);

  /** A opcao tocada: o texto dela e a referencia da pergunta. Com um envio em andamento nada sai (o toque duplo). */
  const answer = useCallback((text: string, answerTo: AnswerToInput) => dispatch(text, operationId(), answerTo), [dispatch]);

  /** "Tentar de novo" ou "Enviar mesmo assim": tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id, se a falha foi de rede). */
  const retry = useCallback(
    (errorId: string) => {
      const error = messagesRef.current.find((message) => message.id === errorId);
      if (error?.role !== "error" || pendingRef.current) return;
      const { messageId, reuseMessageId, retryText } = error;
      const failed = messagesRef.current.find((message) => message.id === messageId);
      // A opcao segue resposta a pergunta: o turno que falhou nao a fecha, e a API recusa a que ja foi respondida.
      const answerTo = failed?.role === "user" ? failed.answerTo : undefined;
      // "Enviar mesmo assim"; e o que ja saiu assim e falhou por outro motivo nao pede o aviso de novo.
      const allowSensitive = error.failureCode === "sensitive_data" || (failed?.role === "user" && failed.allowSensitive === true);
      commitMessages((current) =>
        current.filter((message) =>
          message.id !== errorId && message.id !== messageId && message.id !== `${messageId}-process` && message.id !== `${messageId}-steps`));
      commitTraces((current) => current.filter((entry) => entry.id !== messageId));
      dispatch(retryText, reuseMessageId ? messageId : operationId(), answerTo, allowSensitive);
    },
    [commitMessages, commitTraces, dispatch, messagesRef, pendingRef],
  );

  return { send, answer, retry };
}
