"use client";

import { isMachineProviderId, isSuccessRequestStatus } from "@repo/contracts";
import type { RequestDto } from "@repo/contracts";
import { useCallback } from "react";
import { ApiError } from "@/lib/api/authed-fetch";
import { cancelRequest, getRequest } from "@/lib/api/requests";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import { ERROR_TEXTS, RESUMABLE, endCode, explainedByServer, type ChatFailureCode } from "./chat-failures";
import { pendingLabelOf } from "./chat-texts";
import type { AgentChatMessage, AgentChatOther } from "./chat-types";
import { agentOf, answerSource, currentTurnView, ownTurnView, turnAnswered, turnRunning } from "./chat-turns";
import { agentChatStepsOf } from "./agent-chat-steps";
import { reviewChoiceOf } from "./review-choice";
import { isClaudeCode } from "./model-selection";
import { currentModelOptions, currentModelSelection, loadModelOptions } from "./model-selection-store";
import type { ChatSession } from "./use-chat-session";

/** Quanto tempo a caixa de processo espera o servidor terminar antes de dar o pedido como perdido. */
const PROCESS_TIMEOUT_MS = 180_000;
/** Um turno do Claude Code da assinatura roda ferramentas por ate 30 minutos na API (ADR 0037); o chat espera um pouco mais. */
const CLAUDE_CODE_TIMEOUT_MS = 31 * 60_000;
/** Falhas seguidas ao consultar o processo antes de desistir de acompanhar. */
const PROCESS_POLL_FAILURES = 5;

/**
 * Acompanhar um pedido ate o fim: consultar o servidor, mostrar o estado na caixa de processo e no rastro, fechar o
 * pedido com a resposta ou com o erro, e acompanhar por tras as conversas que a tela deixou.
 */
export function useChatFollowing(session: ChatSession, processPollMs: number) {
  const {
    disposedRef, followingRef, backgroundRef, onEntitiesChangedRef, pendingRef,
    commitMessages, commitPending, commitRefused, commitTraces, messagesRef, setOthers, commitReview, reviewSavingRef,
  } = session;

  /**
   * Acompanha, por tras, uma conversa que a tela deixou: nada dela entra na conversa que esta aberta. A agenda atualiza
   * quando o turno grava um registro (ou, no modelo, quando responde), e a faixa "Em andamento" mostra o
   * titulo e o status dele ate o fim. Sem a rede (varias falhas seguidas) ou sem a sessao, deixa de acompanhar.
   */
  const watchInBackground = useCallback(
    async (requestId: string, fallbackTitle: string): Promise<void> => {
      if (backgroundRef.current.has(requestId)) return;
      backgroundRef.current.add(requestId);
      const touched = new Set<string>();
      let failures = 0;
      const leave = () => {
        backgroundRef.current.delete(requestId);
        if (!disposedRef.current) setOthers((current) => current.filter((other) => other.id !== requestId));
      };
      while (!disposedRef.current && backgroundRef.current.has(requestId)) {
        try {
          const view = await getRequest(requestId);
          failures = 0;
          if (disposedRef.current) return;
          const open = isOpenRequest(view.status);
          let changed = false;
          for (const entity of view.entities) {
            if (touched.has(`${entity.operation}:${entity.id}`)) continue;
            touched.add(`${entity.operation}:${entity.id}`);
            changed = true;
          }
          // O modelo pode mexer em qualquer registro: a resposta dele sempre atualiza a agenda.
          if (!open && agentOf(view.route) && isSuccessRequestStatus(view.status)) changed = true;
          if (changed) onEntitiesChangedRef.current?.();
          if (!open) {
            leave();
            return;
          }
          const entry: AgentChatOther = { id: requestId, title: view.title || fallbackTitle, status: view.status };
          setOthers((current) =>
            current.some((other) => other.id === requestId)
              ? current.map((other) => (other.id === requestId ? entry : other))
              : [...current, entry]);
        } catch (error) {
          failures += 1;
          if ((error instanceof ApiError && error.status === 401) || failures >= PROCESS_POLL_FAILURES) {
            leave();
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, processPollMs));
      }
    },
    [backgroundRef, disposedRef, onEntitiesChangedRef, processPollMs, setOthers],
  );

  const fail = useCallback(
    /**
     * `text` troca o texto do codigo pelo que o servidor escreveu (o aviso do agente desligado); com `final`, sem "Tentar de
     * novo".
     */
    (id: string, code: ChatFailureCode, text?: string, final = false) => {
      if (!followingRef.current.has(id)) return;
      followingRef.current.delete(id);
      if (pendingRef.current?.id === id) commitPending(null);
      const found = messagesRef.current.find((message) => message.id === id);
      const request = found?.role === "user" ? found : undefined;
      commitMessages((current) => [
        ...current.map((message) =>
          message.id === id && message.role === "user" && code !== "cancelled" && code !== "interrupted" ? { ...message, failed: true } : message,
        ),
        {
          id: `${id}-error`,
          role: "error",
          text: text ?? ERROR_TEXTS[code],
          // O dado sensivel volta ao campo para a pessoa corrigir, e ela tambem pode enviar mesmo assim (ADR 0062).
          retryText: final ? "" : request?.text ?? "",
          messageId: id,
          reuseMessageId: RESUMABLE.has(code),
          failureCode: code,
        },
      ]);
      if (code === "sensitive_data" && request) commitRefused({ id, sent: request.text });
      // O pedido acabou sem resposta: o rastro para de girar onde estava.
      commitTraces((current) => current.map((entry) => (entry.id === id ? { ...entry, running: false } : entry)));
      if (code === "connection_lost") onEntitiesChangedRef.current?.();
      // O total grátis acabou: o seletor deixa de oferecê-lo, e quem já não tem provedor passa a ler o aviso certo.
      if (code === "free_limit_reached") void loadModelOptions(true).catch(() => undefined);
    },
    [commitMessages, commitPending, commitRefused, commitTraces, followingRef, messagesRef, onEntitiesChangedRef, pendingRef],
  );

  /**
   * Mostra o estado do pedido na caixa de processo e no rastro da aba "Processo". O pedido por passos que o
   * roteador nao reconhece vai ao agente geral: a caixa de processo sai e a conversa segue com os passos do rastro e a
   * resposta. O modo modelo segue do mesmo jeito.
   */
  const applyView = useCallback(
    (id: string, view: RequestDto) => {
      const processId = `${id}-process`;
      const agent = agentOf(view.route);
      // A escolha de revisao da conversa vem do servidor (ele a muda tambem pelo detalhe da tarefa e pelo agente).
      const choice = reviewChoiceOf(view);
      if (choice && !reviewSavingRef.current) commitReview(choice);
      commitMessages((current) =>
        agent
          ? current.filter((message) => message.id !== processId)
          : current.map((message) => (message.id === processId ? { id: processId, role: "process", request: currentTurnView(view) } : message)));
      const route = agent ?? "steps";
      commitTraces((current) =>
        current.map((entry) =>
          entry.id === id
            ? { ...entry, route, running: turnRunning(view), trace: view.trace ?? null, ...(view.cache ? { cache: view.cache } : {}) }
            : entry));
      const label = agent ? pendingLabelOf(agent, view.model ?? currentModelSelection(), currentModelOptions(), view.local) : undefined;
      if (label && turnRunning(view) && pendingRef.current?.id === id && pendingRef.current.label !== label) {
        commitPending({ ...pendingRef.current, label });
      }
      // O programa do computador relata aos poucos: o texto até agora entra na conversa como um balão que o fim troca pela resposta.
      if (view.route === "local") {
        const draftId = `${id}-draft`;
        const draft = turnRunning(view) ? currentTurnView(view).draft : undefined;
        commitMessages((current) => {
          const rest = current.filter((message) => message.id !== draftId);
          return draft ? [...rest, { id: draftId, role: "assistant", text: draft, entities: [] }] : rest;
        });
      }
      // O modelo não grava passos: os pensamentos e as ferramentas vêm do rastro, ao vivo e depois do fim.
      if (agent) {
        const steps = agentChatStepsOf(view.trace?.entries);
        if (steps.length > 0) {
          const stepsId = `${id}-steps`;
          const message: AgentChatMessage = { id: stepsId, role: "agent-steps", steps, running: turnRunning(view) };
          commitMessages((current) =>
            current.some((entry) => entry.id === stepsId)
              ? current.map((entry) => (entry.id === stepsId ? message : entry))
              : [...current, message]);
        }
      }
    },
    [commitMessages, commitPending, commitReview, commitTraces, pendingRef, reviewSavingRef],
  );

  /**
   * O pedido terminou: feito (com a agenda atualizada se algo mudou), parado numa pergunta do agente (a pergunta e a fala
   * dele, e a mensagem seguinte responde), ou falhou / foi cancelado.
   */
  const finishRequest = useCallback(
    (id: string, view: RequestDto) => {
      applyView(id, view);
      // O pedido gastou (ou devolveu) um pedido grátis: o seletor lê o saldo de novo, por trás.
      if (currentModelOptions()?.free) void loadModelOptions(true).catch(() => undefined);
      if (turnAnswered(view)) {
        followingRef.current.delete(id);
        if (pendingRef.current?.id === id) commitPending(null);
        if (agentOf(view.route)) {
          // A resposta do agente entra na conversa; ele pode ter mexido em qualquer registro, então a agenda atualiza.
          commitMessages((current) => [
            ...current,
            {
              id: `${id}-answer`, role: "assistant", text: view.message ?? "", entities: [],
              ...(view.scheduledTasks ? { scheduledTasks: view.scheduledTasks } : {}),
              ...answerSource(currentTurnView(view)),
            },
          ]);
          onEntitiesChangedRef.current?.();
          return;
        }
        // Criar, editar e vincular mudam a agenda; uma consulta pura ou uma resposta nao.
        if (view.entities.length > 0) onEntitiesChangedRef.current?.();
        return;
      }
      // Um pedido que falhou ou foi cancelado pode ter gravado algo antes de parar.
      if (view.entities.length > 0) onEntitiesChangedRef.current?.();
      // O agente desligado e o dado sensivel: o servidor escreve o aviso, que diz mais que o texto do codigo.
      // Na conversa local o motivo vem escrito pelo programa, na mensagem do turno.
      const serverText = explainedByServer(view.errorCode) || (agentOf(view.route) && view.errorCode === "unavailable")
        || (view.route === "local" && Boolean(view.message?.trim()));
      fail(id, endCode(view.status) ?? view.errorCode ?? "internal", serverText ? view.message : undefined);
    },
    [applyView, commitMessages, commitPending, fail, followingRef, onEntitiesChangedRef, pendingRef],
  );

  /**
   * Segue o pedido ate o fim: a caixa mostra cada passo com seu estado. O pedido ja foi aceito pela API
   * (`requestId`); se a consulta falhar, o mesmo id (reenvio do "Tentar de novo") retoma o acompanhamento.
   */
  const followRequest = useCallback(
    async (id: string, requestId: string): Promise<void> => {
      const started = Date.now();
      let deadline = started + PROCESS_TIMEOUT_MS;
      let failures = 0;
      while (!disposedRef.current && followingRef.current.has(id)) {
        try {
          const view = ownTurnView(await getRequest(requestId), id);
          failures = 0;
          // O modelo no computador da pessoa pode ser lento (ele abre, carrega e escreve palavra a palavra), e o programa dele também:
          // espera como o Claude Code.
          const onComputer = view.route === "local" || (view.model !== undefined && isMachineProviderId(view.model.provider));
          if (isClaudeCode(view.model) || onComputer) deadline = started + CLAUDE_CODE_TIMEOUT_MS;
          if (disposedRef.current || !followingRef.current.has(id)) return;
          if (!turnRunning(view)) {
            finishRequest(id, view);
            return;
          }
          applyView(id, view);
        } catch (error) {
          failures += 1;
          if (error instanceof ApiError && error.status === 401) {
            fail(id, "session_expired");
            return;
          }
          if (failures >= PROCESS_POLL_FAILURES) {
            fail(id, "connection_lost");
            return;
          }
        }
        if (Date.now() > deadline) {
          fail(id, "connection_lost");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, processPollMs));
      }
    },
    [applyView, disposedRef, fail, finishRequest, followingRef, processPollMs],
  );

  /** Cancela o pedido aberto pela API. O que ja foi gravado continua gravado; o pedido termina como cancelado. */
  const cancel = useCallback(() => {
    const current = pendingRef.current;
    if (!current?.requestId) return;
    const { id, requestId } = current;
    cancelRequest(requestId).then(
      (view) => {
        if (pendingRef.current?.id === id) finishRequest(id, ownTurnView(view, id));
      },
      () => {
        // Sem resposta do cancelamento não se sabe o estado: o reenvio retoma o mesmo pedido.
        fail(id, "connection_lost");
      },
    );
  }, [fail, finishRequest, pendingRef]);

  return { watchInBackground, fail, applyView, finishRequest, followRequest, cancel, processPollMs };
}

/** O que `useChatFollowing` entrega a quem envia e a quem abre conversas. */
export type ChatFollowing = ReturnType<typeof useChatFollowing>;
