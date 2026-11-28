"use client";

import { isCancelledAgentStatus, isInterruptedAgentStatus, isSuccessAgentStatus } from "@repo/contracts";
import type { AgentTaskStatus, AgentTraceDto, ModelOptionsDto, ModelProvider, ModelSelection, RequestDto, RequestScreenContext, RequestTurnDto } from "@repo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import {
  HermesOffError, ModelOffError, cancelRequest, getRequest, listRequests, sendHermesMessage, sendModelMessage, startRequest,
} from "@/lib/api/requests";
import { type ChatAgent, parseChatCommand } from "./chat-mode-command";
import { type HermesStep, hermesStepsOf } from "./hermes-steps";
import { EFFORT_LABELS, modelName, providerName, providerOf, providerOffText } from "./model-selection";
import {
  chooseModelProvider, currentModelOptions, currentModelSelection, loadModelOptions, modelSelectionForRequest,
  useModelSelection,
} from "./model-selection-store";
import { operationId } from "@/lib/api/operation-id";
import { requestTranscription } from "@/lib/api/transcription";
import { TRANSCRIPTION_TEXTS } from "@/lib/transcription/texts";
import { soleYouTubeVideoLink } from "@/lib/notes/youtube";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";

/** Um registro que a resposta tocou, como a conversa o mostra: o `kind` é o da tela (tarefa ou nota). */
export interface AgentChatEntityRef {
  kind: "task" | "note";
  id: string;
  change: "created" | "updated" | "deleted";
  label?: string;
}

/** O rastro sem o `route`: o da rota por passos, o do Hermes e o do modelo falam a mesma forma. */
export type AgentTraceView = Omit<AgentTraceDto, "route">;

export type AgentChatMessage =
  /** `at` e a hora em que a mensagem foi enviada (ISO): a conversa a mostra na faixa da pessoa. */
  | { id: string; role: "user"; text: string; failed?: boolean; at?: string }
  /** `model` e a escolha que atendeu a resposta (modo modelo): a conversa a mostra no rodape da resposta. */
  | { id: string; role: "assistant"; text: string; entities: AgentChatEntityRef[]; model?: ModelSelection }
  /**
   * `messageId` é o id da mensagem que falhou (o que a API guarda como `clientMessageId`). `reuseMessageId`
   * diz se "Tentar de novo" reenvia com o mesmo id (a API devolve o pedido que já aceitou) ou abre um novo.
   */
  | { id: string; role: "error"; text: string; retryText: string; messageId: string; reuseMessageId: boolean }
  /** A caixa de processo (ADR 003): `null` ate o servidor responder o primeiro estado. Nao entra no historico. */
  | { id: string; role: "process"; request: RequestDto | null }
  /**
   * Os passos do Hermes ou do modelo (ferramentas e pensamentos), ao vivo e depois do fim do turno. Nao entra no
   * historico.
   */
  | { id: string; role: "hermes-steps"; steps: HermesStep[]; running: boolean };

/**
 * O rastro de um pedido, para a aba "Processo": um por pedido enviado, na ordem da conversa. `trace` fica
 * `null` ate o servidor responder o primeiro estado (ou quando ele nao manda rastro).
 */
export interface AgentChatTrace {
  /** O id da mensagem do usuario. */
  id: string;
  request: string;
  route: "steps" | ChatAgent;
  running: boolean;
  trace: AgentTraceView | null;
}

export interface AgentChatPending {
  id: string;
  label?: string;
  /** O pedido aceito pela API (o que o botão de cancelar cancela). Ausente até a API aceitar. */
  requestId?: string;
}

/**
 * Uma conversa que o chat deixou (o "+") com o turno ainda rodando: a faixa "Em andamento" a lista com o titulo e o
 * status do turno. `id` e o da tarefa `chat`.
 */
export interface AgentChatOther {
  id: string;
  title: string;
  status: AgentTaskStatus;
}

/**
 * A conversa (tarefa `chat`) que o chat abriu pelo detalhe: o link "Ver tarefa" do topo a usa, e `model` e o que a
 * conversa fixou no modo modelo (o nome dele e o titulo do chat).
 */
export interface AgentChatConversation {
  id: string;
  title: string;
  model?: ModelSelection;
}

/** Por que um pedido falhou; cada codigo tem seu texto em `ERROR_TEXTS`. */
export type ChatFailureCode =
  | "invalid_input"
  | "forbidden"
  | "limit_reached"
  | "conflict"
  | "unavailable"
  | "cancelled"
  | "interrupted"
  | "internal"
  | "connection_lost"
  | "connection_failed"
  | "session_expired";

interface UseAgentChatOptions {
  /** Sem usuario (sessao ainda nao respondeu, ou ninguem entrou) nada e enviado. */
  userId: string | undefined;
  context?: RequestScreenContext;
  /** Chamado quando uma resposta mexeu em registros — ou pode ter mexido. */
  onEntitiesChanged?: () => void;
  /** Intervalo entre consultas do pedido (por passos ou do Hermes); os testes o encurtam. */
  processPollMs?: number;
}

/** Quanto tempo a caixa de processo espera o servidor terminar antes de dar o pedido como perdido. */
const PROCESS_TIMEOUT_MS = 180_000;
/** Falhas seguidas ao consultar o processo antes de desistir de acompanhar. */
const PROCESS_POLL_FAILURES = 5;
const LEAVE_TEXT = "De volta ao assistente da agenda.";

const HERMES_OFF_TEXT = "O Hermes está desligado neste ambiente (AI_AUTOMATION).";
const HERMES_ENTER_TEXT = "Agora você está falando com o Hermes. Escreva /app para voltar ao assistente da agenda.";
const MODEL_OFF_TEXT = "O modo modelo está desligado neste ambiente.";


/** "Falando com o Hermes" ou "Falando com Sonnet 5.5": o que o chat diz enquanto espera a resposta do agente. */
function pendingLabelOf(agent: ChatAgent, selection: ModelSelection | undefined, options: ModelOptionsDto | null): string {
  if (agent === "hermes") return "Falando com o Hermes";
  return selection ? `Falando com ${modelName(options, selection)}` : "Falando com o modelo";
}

/** O que o modo modelo diz ao entrar: o nome do modelo e o do provedor, e como voltar. */
function modelEnterText(options: ModelOptionsDto, selection: ModelSelection): string {
  return `Agora você está falando com ${modelName(options, selection)} (${providerName(options, selection.provider)}). Escreva /app para voltar ao assistente da agenda.`;
}

const nowIso = () => new Date().toISOString();

/**
 * Os turnos de uma conversa como o chat os le: `turns` em ordem (o topo espelha o ultimo) ou, num pedido sem eles, o
 * proprio pedido como um turno so.
 */
function turnsOf(view: RequestDto): RequestTurnDto[] {
  if (view.turns && view.turns.length > 0) return view.turns;
  return [{
    id: view.turnId ?? view.id,
    route: view.route,
    status: view.status,
    text: view.text ?? view.title,
    createdAt: view.createdAt,
    ...(isOpenRequest(view.status) ? {} : { finishedAt: view.updatedAt }),
    steps: view.steps,
    entities: view.entities,
    ...(view.message ? { message: view.message } : {}),
    ...(view.errorCode ? { errorCode: view.errorCode } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    ...(view.trace ? { trace: view.trace } : {}),
  }];
}

/** O turno como um pedido: a identidade da conversa com o que o turno fez (o que `ProcessAnswer` e `applyView` leem). */
function turnView(conversation: RequestDto, turn: RequestTurnDto): RequestDto {
  const { turns: _turns, message: _message, errorCode: _errorCode, progress: _progress, trace: _trace, text: _text, ...base } = conversation;
  return {
    ...base,
    turnId: turn.id,
    route: turn.route,
    status: turn.status,
    text: turn.text,
    steps: turn.steps,
    entities: turn.entities,
    ...(turn.message ? { message: turn.message } : {}),
    ...(turn.errorCode ? { errorCode: turn.errorCode } : {}),
    ...(turn.progress ? { progress: turn.progress } : {}),
    ...(turn.trace ? { trace: turn.trace } : {}),
  };
}

/** A rota do pedido e a de um agente de modo: o pedido nao tem passos gravados e a resposta vem inteira. */
function agentOf(route: RequestDto["route"]): ChatAgent | null {
  return route === "hermes" || route === "model" ? route : null;
}

const ERROR_TEXTS: Record<ChatFailureCode, string> = {
  invalid_input: "Não consegui ler essa mensagem. Tente escrever de outro jeito.",
  forbidden: "Você não tem permissão para acessar esses dados.",
  limit_reached: "O pedido ficou grande demais e nada foi gravado. Tente dividir em partes menores.",
  conflict: "Os dados mudaram enquanto eu preparava a resposta. Nada foi gravado; tente de novo.",
  unavailable: "A IA está indisponível agora. Tente de novo em instantes.",
  cancelled: "Pedido cancelado.",
  interrupted: "Pedido interrompido.",
  internal: "Algo deu errado. Tente de novo.",
  connection_lost:
    "A conexão caiu antes da resposta. Se o pedido gravava algo, confira a agenda antes de reenviar.",
  connection_failed: "Não consegui conectar ao assistente. Tente de novo.",
  session_expired: "Sua sessão acabou. Entre de novo para continuar.",
};

/** O pedido que o usuario cancelou ou que o servidor interrompeu termina com o seu proprio aviso; os demais, com o codigo de erro. */
export function endCode(status: AgentTaskStatus): "cancelled" | "interrupted" | undefined {
  if (isCancelledAgentStatus(status)) return "cancelled";
  if (isInterruptedAgentStatus(status)) return "interrupted";
  return undefined;
}

/** O texto que o usuário lê para um código de falha. O detalhe de agente usa o mesmo, sem outra tradução. */
export function agentFailureText(code: ChatFailureCode): string {
  return ERROR_TEXTS[code];
}

/** O aviso do pedido que terminou cancelado ou interrompido ("Pedido cancelado."); `undefined` para os demais status. */
export function agentEndText(status: AgentTaskStatus): string | undefined {
  const code = endCode(status);
  return code ? agentFailureText(code) : undefined;
}

/** O mesmo aviso sem o ponto final, para a linha de estado ("Pedido cancelado"). */
export function agentEndLabel(status: AgentTaskStatus): string | undefined {
  return agentEndText(status)?.replace(/\.$/, "");
}

/**
 * Falhas de rede ou de sessão: reenviar a mesma mensagem (mesmo id) não abre um segundo pedido, porque a API
 * devolve o que já aceitou. As demais são do pedido; "Tentar de novo" abre um pedido novo.
 */
const RESUMABLE: ReadonlySet<ChatFailureCode> = new Set(["connection_failed", "connection_lost", "session_expired"]);

/** Por que o envio do pedido falhou, do ponto de vista do chat. */
export function startFailureCode(error: unknown): ChatFailureCode {
  if (error instanceof ApiError && error.status === 401) return "session_expired";
  if (error instanceof ApiRequestError) {
    if (error.kind === "invalid_input") return "invalid_input";
    if (error.kind === "forbidden") return "forbidden";
    if (error.kind === "conflict") return "conflict";
    if (error.kind === "unavailable") return "unavailable";
  }
  return "connection_failed";
}

/**
 * A conversa da agenda. Cada mensagem vira um pedido na API (rota por passos) ou, com `/hermes` ou um comando de modelo
 * (`/modelo`, `/claude`, `/openai`, `/openrouter`), vai ao Hermes (ADR 004) ou ao modelo escolhido (ADR 0019). O historico e so do que esta na tela: nada e recarregado do servidor.
 *
 * A escolha de provedor, modelo e esforco e a da pagina (`model-selection-store`): o campo a mostra sempre e ela vai
 * em todo pedido que usa modelo, o da rota por passos e o do modo modelo. So o Hermes responde com o modelo dele.
 */
export function useAgentChat({
  userId,
  context,
  onEntitiesChanged,
  processPollMs = 1000,
}: UseAgentChatOptions) {
  const disposedRef = useRef(false);
  /** `/hermes` ou um comando de modelo liga o modo: as mensagens seguintes vao ao agente ate `/app`, ou ate comecar de novo. */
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
  /** A conversa que o chat abriu pelo detalhe da tarefa; `null` na conversa que nasceu aqui. */
  const [conversation, setConversation] = useState<AgentChatConversation | null>(null);
  const conversationRef = useRef<AgentChatConversation | null>(null);
  /**
   * O modelo e da conversa, nao do seletor: o do primeiro turno vale para todos (a API guarda so esse). Aqui fica o que a
   * conversa da tela fixou: o id dela, a rota (`null` e o assistente da agenda) e o modelo (ausente no Hermes, e quando
   * o primeiro turno foi sem escolha). O seletor so vale para a primeira mensagem de uma conversa nova.
   */
  const fixedRef = useRef<{ id: string; mode: ChatAgent | null; model?: ModelSelection } | null>(null);
  const [conversationModel, setConversationModel] = useState<ModelSelection | undefined>(undefined);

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

  /** A conversa da tela fixa o modelo do primeiro turno; os turnos seguintes nao a mudam. */
  const rememberConversation = useCallback((id: string, mode: ChatAgent | null, model: ModelSelection | undefined) => {
    if (fixedRef.current?.id === id) return;
    fixedRef.current = { id, mode, ...(model ? { model } : {}) };
    setConversationModel(model);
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

  /**
   * Acompanha, por tras, uma conversa que a tela deixou: nada dela entra na conversa que esta aberta. A agenda atualiza
   * quando o turno grava um registro (ou, no Hermes e no modelo, quando responde), e a faixa "Em andamento" mostra o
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
          // O Hermes e o modelo podem mexer em qualquer registro: a resposta deles sempre atualiza a agenda.
          if (!open && agentOf(view.route) && isSuccessAgentStatus(view.status)) changed = true;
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
    [processPollMs],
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
    setConversationModel(undefined);
    commitAgentMode(null);
    commitPending(null);
    commitConversation(null);
    followingRef.current.clear();
    sessionRef.current = undefined;
    messagesRef.current = [];
    setMessages([]);
    tracesRef.current = [];
    setTraces([]);
    for (const [requestId, title] of leaving) void watchInBackground(requestId, title);
  }, [commitAgentMode, commitConversation, commitPending, watchInBackground]);

  /** Comecar de novo e estado local e nunca trava. O seletor continua no campo; as opcoes sao lidas de novo, por tras. */
  const startNewConversation = useCallback(() => {
    leaveScreen();
    void loadModelOptions(true).catch(() => undefined);
  }, [leaveScreen]);

  const fail = useCallback(
    /** `text` troca o texto do codigo pelo que o servidor escreveu (o aviso do agente desligado). */
    (id: string, code: ChatFailureCode, text?: string) => {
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
          retryText: request?.text ?? "",
          messageId: id,
          reuseMessageId: RESUMABLE.has(code),
        },
      ]);
      // O pedido acabou sem resposta: o rastro para de girar onde estava.
      commitTraces((current) => current.map((entry) => (entry.id === id ? { ...entry, running: false } : entry)));
      if (code === "connection_lost") onEntitiesChangedRef.current?.();
    },
    [commitMessages, commitPending, commitTraces],
  );

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      backgroundRef.current.clear();
      commitPending(null);
    };
  }, [commitPending]);

  /**
   * Mostra o estado do pedido na caixa de processo e no rastro da aba "Processo". O pedido por passos que o
   * roteador nao reconhece vai ao Hermes (o fallback e sempre ele): a caixa de processo sai e a conversa segue
   * como no `/hermes`, com os passos do rastro e a resposta. O modo modelo segue do mesmo jeito.
   */
  const applyView = useCallback(
    (id: string, view: RequestDto) => {
      const processId = `${id}-process`;
      const agent = agentOf(view.route);
      commitMessages((current) =>
        agent
          ? current.filter((message) => message.id !== processId)
          : current.map((message) => (message.id === processId ? { id: processId, role: "process", request: view } : message)));
      const route = agent ?? "steps";
      commitTraces((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, route, running: isOpenRequest(view.status), trace: view.trace ?? null } : entry));
      const label = agent ? pendingLabelOf(agent, view.model ?? currentModelSelection(), currentModelOptions()) : undefined;
      if (label && isOpenRequest(view.status) && pendingRef.current?.id === id && pendingRef.current.label !== label) {
        commitPending({ ...pendingRef.current, label });
      }
      // O Hermes e o modelo não gravam passos: os pensamentos e as ferramentas vêm do rastro, ao vivo e depois do fim.
      if (agent) {
        const steps = hermesStepsOf(view.trace?.entries);
        if (steps.length > 0) {
          const stepsId = `${id}-steps`;
          const message: AgentChatMessage = { id: stepsId, role: "hermes-steps", steps, running: isOpenRequest(view.status) };
          commitMessages((current) =>
            current.some((entry) => entry.id === stepsId)
              ? current.map((entry) => (entry.id === stepsId ? message : entry))
              : [...current, message]);
        }
      }
    },
    [commitMessages, commitPending, commitTraces],
  );

  /** O pedido terminou: feito (com a agenda atualizada se algo mudou), ou falhou / foi cancelado. */
  const finishRequest = useCallback(
    (id: string, view: RequestDto) => {
      applyView(id, view);
      if (isSuccessAgentStatus(view.status)) {
        followingRef.current.delete(id);
        if (pendingRef.current?.id === id) commitPending(null);
        if (agentOf(view.route)) {
          // A resposta do agente entra na conversa; ele pode ter mexido em qualquer registro, então a agenda atualiza.
          commitMessages((current) => [
            ...current,
            { id: `${id}-answer`, role: "assistant", text: view.message ?? "", entities: [], ...(view.model ? { model: view.model } : {}) },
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
      // O agente desligado: o servidor escreve o aviso, que diz mais que o texto do codigo.
      const notice = agentOf(view.route) && view.errorCode === "unavailable" ? view.message : undefined;
      fail(id, endCode(view.status) ?? view.errorCode ?? "internal", notice);
    },
    [applyView, commitMessages, commitPending, fail],
  );

  /**
   * Segue o pedido ate o fim: a caixa mostra cada passo com seu estado. O pedido ja foi aceito pela API
   * (`requestId`); se a consulta falhar, o mesmo id (reenvio do "Tentar de novo") retoma o acompanhamento.
   */
  const followRequest = useCallback(
    async (id: string, requestId: string): Promise<void> => {
      const deadline = Date.now() + PROCESS_TIMEOUT_MS;
      let failures = 0;
      while (!disposedRef.current && followingRef.current.has(id)) {
        try {
          const view = await getRequest(requestId);
          failures = 0;
          if (disposedRef.current || !followingRef.current.has(id)) return;
          if (!isOpenRequest(view.status)) {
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
    [applyView, fail, finishRequest, processPollMs],
  );

  /**
   * Abre o pedido na API (com o id da mensagem como `clientMessageId` e, depois da primeira, o da primeira
   * mensagem como `sessionId`) e o acompanha ate o fim. O pedido leva a escolha de modelo que o campo mostra: os
   * agentes dos passos rodam com ela. Sem o modo modelo neste ambiente, vai sem escolha.
   */
  const runRequest = useCallback(
    async (id: string, text: string): Promise<void> => {
      if (!userId) return;
      const epoch = epochRef.current;
      let requestId: string;
      let selection: ModelSelection | undefined;
      try {
        const fixed = fixedFor(null);
        // Os turnos seguintes levam o modelo da conversa; so a primeira mensagem usa o seletor.
        selection = fixed ? fixed.model : await modelSelectionForRequest();
        requestId = await startRequest({
          userId,
          text,
          ...(context ? { context } : {}),
          ...(sessionRef.current ? { sessionId: sessionRef.current } : {}),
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
    [commitMessages, commitPending, context, fail, fixedFor, followRequest, rememberConversation, showTrace, userId, watchInBackground],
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
    [commitMessages, commitPending, fail, userId],
  );

  /**
   * A mensagem a um agente de modo: vira um pedido na rota do agente, com o id da mensagem (reenviar não abre
   * outro) e a sessão; no modo modelo, com a escolha atual de provedor, modelo e esforço. O pedido é acompanhado
   * como os demais: os passos vêm do rastro e a resposta, em `message`. Com o agente desligado a API responde não
   * encontrado: o chat avisa e sai do modo.
   */
  const runAgent = useCallback(
    async (agent: ChatAgent, id: string, text: string): Promise<void> => {
      if (!userId) return;
      const epoch = epochRef.current;
      let request: RequestDto;
      let selection: ModelSelection | undefined;
      try {
        const body = {
          userId,
          text,
          clientMessageId: id,
          ...(sessionRef.current ? { sessionId: sessionRef.current } : {}),
        };
        if (agent === "model") {
          await loadModelOptions();
          // Os turnos seguintes levam o modelo da conversa; so a primeira mensagem usa o seletor.
          selection = fixedFor("model")?.model ?? currentModelSelection();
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
    [commitAgentMode, commitMessages, commitPending, fail, fixedFor, followRequest, rememberConversation, showTrace, userId, watchInBackground],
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
    [commitAgentMode, commitMessages, commitPending, fail, runAgent],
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
        commitMessages((current) => [...current, { id, role: "user", text: trimmed, at: nowIso() }, notice(LEAVE_TEXT)]);
        return true;
      }
      if (command?.kind === "agent" && command.agent === "hermes" && command.text === null) {
        commitAgentMode("hermes");
        commitMessages((current) => [...current, { id, role: "user", text: trimmed, at: nowIso() }, notice(HERMES_ENTER_TEXT)]);
        return true;
      }
      if (command?.kind === "agent" && command.agent === "hermes") commitAgentMode("hermes");

      commitMessages((current) => [...current, { id, role: "user", text: trimmed, at: nowIso() }]);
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
        else void runRequest(id, trimmed);
      };
      if (recoveringRef.current) deferredRef.current.push(run);
      else run();
      return true;
    },
    [commitAgentMode, commitMessages, commitPending, enterModelMode, runAgent, runRequest, runTranscription, userId],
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
    [commitMessages, commitTraces, dispatch],
  );

  /** Cancela o pedido aberto pela API. O que ja foi gravado continua gravado; o pedido termina como cancelado. */
  const cancel = useCallback(() => {
    const current = pendingRef.current;
    if (!current?.requestId) return;
    const { id, requestId } = current;
    cancelRequest(requestId).then(
      (view) => {
        if (pendingRef.current?.id === id) finishRequest(id, view);
      },
      () => {
        // Sem resposta do cancelamento não se sabe o estado: o reenvio retoma o mesmo pedido.
        fail(id, "connection_lost");
      },
    );
  }, [fail, finishRequest]);

  /**
   * Abre no chat uma conversa que ja existe (a tarefa `chat`, pelo "Continuar de onde parou" do detalhe): le os turnos e
   * os mostra em ordem, no modo e no modelo que a conversa fixou, de modo que a proxima mensagem e mais um turno dela.
   * Um turno em andamento e acompanhado como um recem-enviado. A conversa que estava na tela, se roda, segue por tras.
   * `hermes` diz se a conversa e do Hermes (o cartao da tarefa sabe; a rota do turno nao distingue o fallback do
   * assistente da agenda). Sem a conversa, o chat avisa e fica como estava.
   */
  const openConversation = useCallback(
    async (id: string, hint: { hermes?: boolean } = {}): Promise<void> => {
      if (!userId) return;
      if (sessionRef.current === id) {
        // Ja esta na tela: so garante o link da tarefa no topo.
        if (!conversationRef.current) {
          const first = messagesRef.current.find((message) => message.role === "user");
          commitConversation({ id, title: first?.role === "user" ? first.text : "" });
        }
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
          { id: `open-${id}-error`, role: "error", text: ERROR_TEXTS[code], retryText: "", messageId: id, reuseMessageId: false },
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
      const first = turns[0];
      const mode = first ? agentOf(first.route) : null;
      commitAgentMode(mode === "hermes" && hint.hermes === false ? null : mode);
      commitConversation({ id, title: view.title, ...(view.model ? { model: view.model } : {}) });
      rememberConversation(id, agentModeRef.current, view.model);

      const opened: AgentChatMessage[] = [];
      const last = turns.length - 1;
      turns.forEach((turn, index) => {
        const as = turnView(view, turn);
        const agent = agentOf(turn.route);
        const running = isOpenRequest(turn.status);
        const success = isSuccessAgentStatus(turn.status);
        const code = running || success ? undefined : endCode(turn.status) ?? turn.errorCode ?? "internal";
        const failed = code !== undefined && code !== "cancelled" && code !== "interrupted";
        opened.push({ id: turn.id, role: "user", text: turn.text, at: turn.createdAt, ...(failed ? { failed: true } : {}) });
        if (!agent) opened.push({ id: `${turn.id}-process`, role: "process", request: as });
        if (success && agent) {
          opened.push({ id: `${turn.id}-answer`, role: "assistant", text: turn.message ?? "", entities: [], ...(view.model ? { model: view.model } : {}) });
        }
        if (code) {
          const notice = agent && code === "unavailable" ? turn.message : undefined;
          opened.push({
            id: `${turn.id}-error`, role: "error", text: notice ?? ERROR_TEXTS[code], retryText: turn.text, messageId: turn.id, reuseMessageId: false,
          });
        }
      });
      messagesRef.current = opened;
      setMessages(opened);
      commitTraces(() =>
        turns.map((turn) => ({
          id: turn.id,
          request: turn.text,
          route: agentOf(turn.route) ?? "steps",
          running: isOpenRequest(turn.status),
          trace: turn.trace ?? null,
        })));

      // Um turno em andamento (o ultimo) segue como um recem-enviado: o passo vai na linha de status.
      const tail = turns[last];
      if (tail && isOpenRequest(tail.status)) {
        const tailView = turnView(view, tail);
        const agent = agentOf(tail.route);
        followingRef.current.add(tail.id);
        const label = agent ? pendingLabelOf(agent, view.model ?? currentModelSelection(), currentModelOptions()) : "Realizando processos";
        commitPending({ id: tail.id, label, requestId: id });
        applyView(tail.id, tailView);
        void followRequest(tail.id, id);
      }
    },
    [applyView, commitAgentMode, commitConversation, commitMessages, commitPending, commitTraces, followRequest, leaveScreen, rememberConversation, userId],
  );

  /**
   * `/model` numa conversa que ja comecou: o modelo e o do primeiro turno e nao muda, entao o chat diz qual e, em vez de
   * abrir a folha da escolha (que so vale para uma conversa nova).
   */
  const showConversationModel = useCallback(() => {
    const fixed = fixedRef.current?.model;
    if (!fixed) return;
    const options = currentModelOptions();
    const text = `Esta conversa usa ${modelName(options, fixed)} (${providerName(options, fixed.provider)}), esforço ${EFFORT_LABELS[fixed.effort].toLowerCase()}, o modelo do primeiro turno. Para escolher outro, comece uma conversa nova com o +.`;
    commitMessages((current) => [...current, { id: `${operationId()}-model-notice`, role: "assistant", text, entities: [] }]);
  }, [commitMessages]);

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
  }, [userId, watchInBackground]);

  return {
    messages,
    pending,
    /** O rastro de cada pedido da conversa, para a aba "Processo". */
    traces,
    /** As outras conversas com turno rodando (as que o "+" deixou): a faixa "Em andamento" do chat. */
    others,
    /** A conversa aberta pelo detalhe da tarefa (o link "Ver tarefa" do topo), ou `null`. */
    conversation,
    openConversation,
    /** O modelo que a conversa da tela fixou no primeiro turno (o seletor so vale para a primeira mensagem), ou `undefined`. */
    conversationModel,
    /** Diz na conversa qual e o modelo dela (o `/model` de uma conversa que ja comecou). */
    showConversationModel,
    ready: Boolean(userId),
    recover,
    /** O agente que recebe as mensagens (`/hermes`, ou o modelo com `/modelo`, `/claude`...), ou `null` no assistente da agenda (`/app`). */
    agentMode,
    /**
     * A escolha de modelo do campo: o que o servidor oferece, a escolha atual e como trocá-la (cada troca vale já,
     * fica no aparelho e vai no próximo pedido, no assistente da agenda e no modo modelo).
     */
    model,
    send,
    retry,
    cancel,
    startNewConversation,
  };
}
