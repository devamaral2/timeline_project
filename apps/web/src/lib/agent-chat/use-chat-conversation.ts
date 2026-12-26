"use client";

import { continuationTurnId } from "@repo/contracts";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { useCallback } from "react";
import { ApiError } from "@/lib/api/authed-fetch";
import { listMachines } from "@/lib/api/machines";
import { getRequest, listRequests, setConversationReview } from "@/lib/api/requests";
import { type LocalTarget, localTargetByName } from "@/lib/machines/local-turn";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import { ERROR_TEXTS, endCode, explainedByServer } from "./chat-failures";
import { pendingLabelOf } from "./chat-texts";
import type { AgentChatMessage, AgentChatTrace, ChatOpenOptions } from "./chat-types";
import { agentOf, answerSource, turnAnswered, turnRunning, turnView, turnsOf } from "./chat-turns";
import { reviewChoiceOf, toggledReviewChoice } from "./review-choice";
import { chooseLocalModel, currentModelOptions, currentModelSelection, loadModelOptions, resetModelSelection } from "./model-selection-store";
import type { ChatFollowing } from "./use-chat-following";
import type { ChatSession } from "./use-chat-session";

/**
 * As falas de um turno lido do servidor. O turno que continuou a conversa depois da decisao nos pedidos de aprovacao
 * (`continuation`) nao tem a da pessoa: o texto dele e do produto, e nao ha o que reenviar.
 */
function turnMessages(view: RequestDto, turn: RequestTurnDto): AgentChatMessage[] {
  const as = turnView(view, turn);
  const agent = agentOf(turn.route);
  // A resposta do agente, ou a pergunta em que ele parou (a vez e da pessoa).
  const success = turnAnswered(turn);
  const code = turnRunning(turn) || success ? undefined : endCode(turn.status) ?? turn.errorCode ?? "internal";
  const failed = code !== undefined && code !== "cancelled" && code !== "interrupted";
  const messages: AgentChatMessage[] = [];
  if (!turn.continuation) {
    messages.push({ id: turn.id, role: "user", text: turn.text, ...(turn.answerTo ? { answerTo: turn.answerTo } : {}), ...(failed ? { failed: true } : {}) });
  }
  if (!agent) messages.push({ id: `${turn.id}-process`, role: "process", request: as });
  if (success && agent) {
    messages.push({
      id: `${turn.id}-answer`, role: "assistant", text: turn.message ?? "", entities: [],
      ...(turn.scheduledTasks ? { scheduledTasks: turn.scheduledTasks } : {}),
      ...answerSource(as),
    });
  }
  if (code) {
    // No modelo do computador (ADR 0093) o motivo da falha vem escrito pelo app, na mensagem do turno.
    const explained = explainedByServer(code) || (agent && code === "unavailable") || (agent === "local" && failed);
    const notice = explained ? turn.message?.trim() || undefined : undefined;
    messages.push({
      id: `${turn.id}-error`, role: "error", text: notice ?? ERROR_TEXTS[code], retryText: turn.continuation ? "" : turn.text,
      messageId: turn.id, reuseMessageId: false, failureCode: code,
    });
  }
  return messages;
}

/** O que a aba "Processo" mostra de um turno lido do servidor. */
function traceOf(turn: RequestTurnDto): AgentChatTrace {
  return {
    id: turn.id,
    request: turn.continuation ? "Depois da sua decisão" : turn.text,
    route: agentOf(turn.route) ?? "steps",
    running: turnRunning(turn),
    trace: turn.trace ?? null,
    ...(turn.cache ? { cache: turn.cache } : {}),
  };
}

/** Quanto o chat espera o worker abrir o turno que continua a conversa; o pedido anulado nao abre nenhum. */
const CONTINUATION_TIMEOUT_MS = 120_000;

/**
 * A conversa que a tela mostra, de ponta a ponta: deixa-la (o "+"), abrir uma que ja existe, dizer qual e o modelo
 * dela e recuperar, ao abrir o chat, as conversas que ainda rodam.
 */
export function useChatConversation(session: ChatSession, following: ChatFollowing, userId: string | undefined) {
  const {
    disposedRef, sessionRef, followingRef, recoveringRef, deferredRef, epochRef, backgroundRef, pendingRef, messagesRef, tracesRef,
    conversationRef, fixedRef, localRef, onEntitiesChangedRef, commitAgentMode, commitConversation, commitMessages, commitPending, commitTraces,
    rememberConversation, setMessages, setTraces, setOthers, setConversationModel, setConversationRoute, setTaskId, agentModeRef,
    reviewRef, reviewSavingRef, commitReview, requestOpenTarget, consumeOpenTarget, turnOfRunRef,
  } = session;
  const { applyView, followRequest, watchInBackground, processPollMs } = following;

  /** Um turno em andamento segue como um recem-enviado: o passo vai na linha de status. */
  const follow = useCallback(
    (view: RequestDto, turn: RequestTurnDto, requestId: string): void => {
      const agent = agentOf(turn.route);
      followingRef.current.add(turn.id);
      const label = agent ? pendingLabelOf(agent, view.model ?? currentModelSelection(), currentModelOptions(), view.local) : "Realizando processos";
      commitPending({ id: turn.id, label, requestId });
      applyView(turn.id, turnView(view, turn));
      void followRequest(turn.id, requestId);
    },
    [applyView, commitPending, followRequest, followingRef],
  );

  /**
   * Decididos os pedidos de aprovacao de uma execucao (ADR 0095), o worker abre um turno que continua a conversa: o chat o
   * espera e o mostra. So com a conversa na tela, e depois do turno que estiver andando.
   */
  const followContinuation = useCallback(
    async (askingRunId: string): Promise<void> => {
      const conversationId = sessionRef.current;
      if (!conversationId) return;
      const id = continuationTurnId(askingRunId);
      const epoch = epochRef.current;
      const here = () => !disposedRef.current && epochRef.current === epoch;
      const shown = () => followingRef.current.has(id) || messagesRef.current.some((message) => message.id.startsWith(`${id}-`));
      let deadline = Date.now() + CONTINUATION_TIMEOUT_MS;
      while (here() && !shown() && Date.now() < deadline) {
        if (pendingRef.current) deadline = Date.now() + CONTINUATION_TIMEOUT_MS;
        else {
          try {
            const view = await getRequest(conversationId);
            const turn = turnsOf(view).find((candidate) => candidate.id === id);
            if (turn && here() && !shown() && !pendingRef.current) {
              if (turn.runId) turnOfRunRef.current.set(turn.runId, turn.id);
              commitMessages((current) => [...current, ...turnMessages(view, turn)]);
              commitTraces((current) => [...current, traceOf(turn)]);
              if (turnRunning(turn)) follow(view, turn, conversationId);
              else onEntitiesChangedRef.current?.();
              return;
            }
          } catch {
            // Sem a leitura, tenta de novo ate o prazo.
          }
        }
        await new Promise((resolve) => setTimeout(resolve, processPollMs));
      }
    },
    [commitMessages, commitTraces, disposedRef, epochRef, follow, followingRef, messagesRef, onEntitiesChangedRef, pendingRef, processPollMs, sessionRef, turnOfRunRef],
  );

  /**
   * Deixa a conversa da tela: limpa a tela, a sessao e volta ao assistente da agenda. A conversa que estava rodando nao
   * e cancelada: o turno dela segue no servidor e o chat o acompanha por tras.
   */
  const leaveScreen = useCallback(() => {
    const leaving = new Map<string, string>();
    if (pendingRef.current || followingRef.current.size > 0) {
      const firstUser = messagesRef.current.find((message) => message.role === "user");
      const opened = conversationRef.current;
      const title = opened && opened.id === sessionRef.current ? opened.title : firstUser?.role === "user" ? firstUser.text : "";
      if (sessionRef.current) leaving.set(sessionRef.current, title);
      const accepted = pendingRef.current?.requestId;
      if (accepted) leaving.set(accepted, title);
    }
    epochRef.current += 1;
    deferredRef.current = [];
    fixedRef.current = null;
    localRef.current = null;
    setConversationModel(undefined);
    setConversationRoute(null);
    setTaskId(null);
    commitAgentMode(null);
    commitPending(null);
    commitConversation(null);
    commitReview(null);
    consumeOpenTarget();
    turnOfRunRef.current.clear();
    followingRef.current.clear();
    sessionRef.current = undefined;
    messagesRef.current = [];
    setMessages([]);
    tracesRef.current = [];
    setTraces([]);
    for (const [requestId, title] of leaving) void watchInBackground(requestId, title);
  }, [
    commitAgentMode, commitConversation, commitPending, commitReview, consumeOpenTarget, conversationRef, deferredRef, epochRef, fixedRef, followingRef,
    localRef, messagesRef, pendingRef, sessionRef, setConversationModel, setConversationRoute, setMessages, setTaskId, setTraces, tracesRef,
    turnOfRunRef, watchInBackground,
  ]);

  /**
   * Comecar de novo e estado local e nunca trava. O seletor continua no campo, mas volta ao padrão da pessoa (o da
   * conversa anterior não vai para a próxima); as opções são lidas de novo, por trás.
   */
  const startNewConversation = useCallback(() => {
    leaveScreen();
    resetModelSelection();
    void loadModelOptions(true).catch(() => undefined);
  }, [leaveScreen]);

  /** O modelo em que a conversa local continua: o do último turno, pronto no computador ligado que a guarda; `undefined` só se lê. */
  const continuableTarget = useCallback(async (view: RequestDto): Promise<LocalTarget | undefined> => {
    if (view.local?.program !== "local-model" || !view.localMachine?.online) return undefined;
    try {
      return localTargetByName((await listMachines()).machines, view.localMachine.id, view.local.model);
    } catch {
      return undefined;
    }
  }, []);

  /**
   * Abre no chat uma conversa que ja existe (a tarefa `chat`, pelo "Continuar de onde parou" do detalhe): le os turnos e
   * os mostra em ordem, no modo e no modelo que a conversa fixou, de modo que a proxima mensagem e mais um turno dela.
   * Um turno em andamento e acompanhado como um recem-enviado. A conversa que estava na tela, se roda, segue por tras.
   * Sem a conversa, o chat avisa e fica como estava.
   *
   * `options` (spec 364, ticket 367): `runId` e a execucao da thread que o chat leva ao turno dela (rolado e destacado pela
   * tela, uma vez) e `focus` poe o foco no campo. A API entrega os turnos mais recentes da conversa (ate o teto do detalhe) e
   * nao tem paginacao para tras: a execucao que nao esta entre eles abre a conversa no fim, sem erro. Sem `options`, abre no fim.
   */
  const openConversation = useCallback(
    async (id: string, options: ChatOpenOptions = {}): Promise<void> => {
      if (!userId) return;
      const wantsTarget = options.runId !== undefined || options.focus === true;
      // Já está na tela: não há o que carregar, mas o pedido de turno e de foco vale.
      if (sessionRef.current === id && !options.reload) {
        if (wantsTarget) requestOpenTarget((options.runId && turnOfRunRef.current.get(options.runId)) || null, options.focus === true);
        return;
      }
      const epoch = epochRef.current;
      let view: RequestDto;
      try {
        view = await getRequest(id);
      } catch (error) {
        if (disposedRef.current || epochRef.current !== epoch) return;
        const code = error instanceof ApiError && error.status === 401 ? "session_expired" : "connection_failed";
        commitMessages((current) => [
          ...current,
          { id: `open-${id}-error`, role: "error", text: ERROR_TEXTS[code], retryText: "", messageId: id, reuseMessageId: false, failureCode: code },
        ]);
        return;
      }
      if (disposedRef.current || epochRef.current !== epoch) return;

      leaveScreen();
      // A conversa que o chat acompanhava por tras passa a ser a da tela.
      backgroundRef.current.delete(id);
      setOthers((current) => current.filter((other) => other.id !== id));
      sessionRef.current = id;

      const turns = turnsOf(view);
      for (const turn of turns) if (turn.runId) turnOfRunRef.current.set(turn.runId, turn.id);
      const first = turns[0];
      const answerer = first ? agentOf(first.route) : null;
      // O chat local (ADR 0032) so se le aqui: a rota do primeiro turno e a da conversa inteira e nao e um modo em que se escreve.
      const local = answerer === "local";
      const mode = answerer === "local" ? null : answerer;
      // A conversa com o modelo de um computador ligado continua pelo web, nesse computador e nesse modelo (ADR 0093).
      const here = epochRef.current; // já depois do leaveScreen: um "+" durante a leitura abaixo é outra conversa
      const target = local ? await continuableTarget(view) : undefined;
      if (disposedRef.current || epochRef.current !== here) return;
      commitAgentMode(mode);
      commitConversation({
        id, title: view.title, ...(view.model ? { model: view.model } : {}), ...(local ? { local: true as const } : {}),
        ...(view.local ? { responder: view.local } : {}),
        ...(target && view.localMachine ? { machine: { id: view.localMachine.id } } : {}),
      });
      commitReview(reviewChoiceOf(view) ?? null);
      rememberConversation(id, agentModeRef.current, view.model);
      localRef.current = target ? { id, ...target } : null;
      if (target) chooseLocalModel(target);

      const opened = turns.flatMap((turn) => turnMessages(view, turn));
      messagesRef.current = opened;
      setMessages(opened);
      commitTraces(() => turns.map(traceOf));

      const tail = turns.at(-1);
      if (tail && turnRunning(tail)) follow(view, tail, id);

      if (wantsTarget) requestOpenTarget((options.runId && turnOfRunRef.current.get(options.runId)) || null, options.focus === true);
    },
    [
      agentModeRef, backgroundRef, continuableTarget, follow, localRef, commitAgentMode, commitConversation, commitMessages, commitReview, commitTraces,
      disposedRef, epochRef, leaveScreen, messagesRef, rememberConversation, requestOpenTarget, sessionRef, setMessages,
      setOthers, turnOfRunRef, userId,
    ],
  );

  /**
   * Um toque em Revisada ou Guardada (os icones embaixo da ultima resposta): liga o que estava desligado ou, no que estava
   * ligado, desliga os dois. A mudanca aparece antes da gravacao e volta se ela falhar. So com a conversa da tela e fora
   * de um turno (os icones nao aparecem com o turno rodando).
   */
  const toggleReview = useCallback(
    async (tapped: "reviewed" | "bookmarked"): Promise<void> => {
      const id = sessionRef.current;
      const before = reviewRef.current;
      if (!id || !before || reviewSavingRef.current) return;
      const next = toggledReviewChoice(before, tapped);
      reviewSavingRef.current = true;
      commitReview(next);
      try {
        await setConversationReview(id, next);
      } catch {
        if (!disposedRef.current && sessionRef.current === id) commitReview(before);
      } finally {
        reviewSavingRef.current = false;
      }
    },
    [commitReview, disposedRef, reviewRef, reviewSavingRef, sessionRef],
  );

  /**
   * Ao abrir o chat: le a lista de pedidos abertos do servidor. As conversas (`chat`) com turno aberto que nao sao a da
   * tela (as de antes de recarregar, ou comecadas em outro aparelho) vao para a faixa "Em andamento", acompanhadas por
   * tras; a conversa da tela nunca recebe turno de outra. A conversa da tela, se ha uma, segue pelo proprio envio. Um
   * envio feito enquanto a lista e lida espera o fim dela. Sem lista (rede), nada muda.
   */
  const recover = useCallback(async (): Promise<void> => {
    if (!userId || recoveringRef.current) return;
    recoveringRef.current = true;
    let open: RequestDto[] = [];
    try {
      open = (await listRequests()).filter((request) => request.kind === "chat" && isOpenRequest(request.status));
    } catch {
      // Sem a lista, o que estava em aberto não volta; a conversa continua como estava.
    }
    recoveringRef.current = false;
    if (disposedRef.current) return;

    // A lista vem do mais novo para o mais antigo; a faixa mostra do mais antigo para o mais novo.
    for (const request of open.filter((candidate) => candidate.id !== sessionRef.current).reverse()) {
      void watchInBackground(request.id, request.title);
    }

    for (const run of deferredRef.current.splice(0)) run();
  }, [deferredRef, disposedRef, recoveringRef, sessionRef, userId, watchInBackground]);

  return { openConversation, startNewConversation, recover, toggleReview, followContinuation };
}
