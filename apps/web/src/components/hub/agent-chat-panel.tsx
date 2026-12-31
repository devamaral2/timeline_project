"use client";

import { ArrowUp, Maximize2, Minimize2, Plus, RotateCcw, Send, Square, X } from "lucide-react";
import Link from "next/link";
import { RunsNavIcon } from "@/components/ui/nav-icons";
import { formatTime } from "@repo/timeline";
import { CHAT_TEXT_MAX_LENGTH, isSuccessRequestStatus, SENSITIVE_DATA_SEND_ANYWAY } from "@repo/contracts";
import { Fragment, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import field from "@/components/detail/entity-ai-edit-bar.module.css";
import { HermesComposer } from "@/components/ui/hermes-composer";
import { HermesGlyph } from "@/components/ui/hermes-glyph";
import { HermesMark, type HermesState } from "@/components/ui/hermes-mark";
import { isModelCommand } from "@/lib/entity-edit/entity-edit-target";
import { briefDate } from "@/lib/dates/day-labels";
import { modelName } from "@/lib/agent-chat/model-selection";
import { choosingAgent, REPLY_TEXTS, replierOf, replyFooter, replyText } from "@/lib/agent-chat/chat-replies";
import { nextTurnIsClaudeCode, useClaudeCommands } from "@/lib/agent-chat/claude-commands";
import { useCommandProjects, usePersonCommands } from "@/lib/agent-chat/person-commands";
import { pendingStepLabel } from "@/lib/agent-chat/pending-step";
import { isModelSettingsFailure } from "@/lib/agent-chat/chat-failures";
import { MODEL_SETTINGS_LINK_TEXT, modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { chatOffText } from "@/lib/providers/free-usage";
import { CHAT_TEXT_CUT_NOTICE } from "@/lib/agent-chat/chat-texts";
import { type AgentChatMessage, useAgentChat } from "@/lib/agent-chat/use-agent-chat";
import type { AppChatCommand, AppChatCommandId, ModelCompanyDto, RequestScreenContext, TaskSituation, TurnOptionDto } from "@repo/contracts";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { useSessionState } from "@/lib/session/use-session";
import { LOCAL_CHAT_NOTE } from "@/lib/machines/local-turn";
import { LOCAL_READ_ONLY_TEXT, localName } from "@/lib/tasks/local-chat";
import { useSpeechRecognition } from "@/lib/speech/use-speech-recognition";
import { requestAgendaRefresh } from "@/components/agenda/agenda-refresh";
import { ExternalWritesFailure, TurnExternalWrites, useExternalWrites, useSettledRuns } from "@/components/external-writes/external-writes";
import { TaskSituationGlyph } from "@/components/tasks/task-situation";
import { type FreeWindow, requestHubOpen } from "./hub-open";
import { AgentTrace } from "./agent-trace";
import { ChatAnswer } from "./chat-answer";
import { ChoosingAgent, ReplyHeader } from "./chat-reply";
import { ModelFooter, useModelPicker } from "./model-picker";
import { OtherConversations } from "./other-conversations";
import { EntityRows, entityChangeLabel } from "./entity-rows";
import { ProcessAnswer } from "./process-answer";
import { ScheduledTaskCards } from "./scheduled-task-cards";
import { COMMAND_ICONS, CommandList, CommandOwners } from "./command-list";
import {
  appCommandsFor, choosingCommand, type CommandItem, commandItems, type CommandReader, completedCommand, HUB_SHORTCUTS, isStopSpeech,
  isWholeCommand, parseCommand, personCommandOf, personCommandsFor,
} from "./hub-commands";
import styles from "@/components/shell/shell.module.css";

/** Quem responde na conversa: o assistente da agenda ou o modelo (pelo nome, numa conversa que fixou um). */
function responderName(chat: ReturnType<typeof useAgentChat>): string {
  if (chat.readOnly) return localName(chat.localResponder);
  if (!chat.agentMode) return "Assistente";
  if (chat.agentMode === "model" && chat.conversation?.model) return modelName(chat.model.options, chat.conversation.model);
  return "Modelo";
}

/** Quanto o turno aberto pela thread fica destacado (a animacao do CSS dura o mesmo: `chatBubble[data-flash]`). */
const TURN_FLASH_MS = 2400;

/** Quanto a voz precisa ficar parada para o que foi dito seguir para a IA. */
const SILENCE_SEND_MS = 1800;

/** O chat e aberto a partir da agenda; o agente decide se isso importa para o pedido. */
const AGENDA_CONTEXT: RequestScreenContext = { screen: "agenda" };

export function entityChipText(entity: AgentChatEntityRef): string {
  const change = entityChangeLabel(entity);
  return entity.label ? `${change} · ${entity.label}` : change;
}

const ENTITY_ROUTES: Record<AgentChatEntityRef["kind"], string> = { task: "tarefas", note: "notas" };

/** A pagina do registro que a resposta tocou; o que foi apagado nao tem para onde ir. */
export function agentEntityHref(userId: string, entity: AgentChatEntityRef): string | undefined {
  if (entity.change === "deleted") return undefined;
  return `/${userId}/${ENTITY_ROUTES[entity.kind]}/${encodeURIComponent(entity.id)}`;
}

/** "10:30" e "12:30" (ou "24:00" no fim do dia) de uma janela livre. */
function windowRange(freeWindow: FreeWindow): { start: string; end: string } {
  return {
    start: formatTime(new Date(freeWindow.startMs).toISOString()),
    end: freeWindow.endsAtMidnight ? "24:00" : formatTime(new Date(freeWindow.endMs).toISOString()),
  };
}

/** "2 h 30 min": quanto dura a janela, por extenso, para o pedido. */
function windowDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ");
}

/** O pedido com a janela anexada: o agente só recebe texto, então a janela vai escrita na frente. */
export function requestWithWindow(freeWindow: FreeWindow, text: string): string {
  const { start, end } = windowRange(freeWindow);
  return `Sobre a janela livre de ${briefDate(freeWindow.dayKey)}, das ${start} às ${end} (${windowDuration(freeWindow.minutes)}): ${text.trim()}`;
}

/**
 * A mensagem com a janela anexada. Um comando (`/tdd ...`) continua no começo dela, que é onde o servidor o procura: a janela entra
 * entre ele e o pedido. Vale também para o que a lista não mostra, para o servidor poder dizer por que ninguém o atende.
 */
export function messageWithWindow(freeWindow: FreeWindow, text: string): string {
  const typed = text.trim();
  const name = /^\/[^\s/]+(?=\s|$)/.exec(typed)?.[0];
  if (!name) return requestWithWindow(freeWindow, typed);
  const request = typed.slice(name.length).trim();
  return request ? `${name} ${requestWithWindow(freeWindow, request)}` : name;
}

/**
 * A conversa da agenda. Fica no `MobileNavigation`, que nunca desmonta: fechar
 * o painel ou trocar de modo nao pode apagar a conversa nem derrubar a
 * resposta em andamento. Fora do modo live (o mockup) nao conecta.
 */
interface AgendaChatOptions {
  live: boolean;
  /** Injetavel pelos testes: `pollMs` encurta o intervalo de consulta do pedido. */
  pollMs?: number;
}

export function useAgendaChat({ live, pollMs }: AgendaChatOptions) {
  const { user, ready } = useSessionState();
  const userId = live ? user?.userId : undefined;
  const chat = useAgentChat({
    userId,
    context: AGENDA_CONTEXT,
    onEntitiesChanged: requestAgendaRefresh,
    processPollMs: pollMs,
  });
  return { chat, signedOut: ready && !user };
}

interface AgentChatPanelProps extends ReturnType<typeof useAgendaChat> {
  /** Tela inteira em vez do painel; quem decide o tamanho e o `MobileNavigation`. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  /** Um comando da barra "/" (`/tarefa`, `/buscar`…) com o texto que veio depois dele. */
  onCommand?: (command: AppChatCommandId, argument: string) => void;
  /** Fecha o painel; tambem e chamado ao abrir um registro da resposta. */
  onClose?: () => void;
  /** Para onde leva cada registro da resposta; sem ela (o mockup), os registros sao so texto. */
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
  /** Para onde leva "Execuções" (a lista de threads, ADR 0045), no lugar do antigo check do topo; sem ela (o mockup) o botão fica desabilitado. */
  runsHref?: string;
  /** A janela livre da agenda que abriu o chat: vai anexada ao campo e ao proximo pedido. */
  freeWindow?: FreeWindow | null;
  onClearFreeWindow?: () => void;
  /** O dia de hoje, para dizer "hoje" na janela anexada. */
  todayKey?: string;
  /**
   * O chat acabou de ser aberto pela pessoa (o botão da barra, o campo do
   * cabeçalho, uma janela livre): já começa ouvindo, sem esperar o toque na onda.
   */
  listenOnOpen?: boolean;
}

/**
 * O "Chat com IA" do painel "Buscar e criar", ligado ao agente de verdade. Tem
 * duas vistas: o inicio (marca, pergunta e campo) e a conversa. Criar e pesquisar saem do proprio campo, pela barra "/".
 * O texto das respostas e texto puro: nada do que o modelo escreve vira HTML.
 */
export function AgentChatPanel({
  chat,
  signedOut,
  expanded = false,
  onToggleExpanded,
  onCommand,
  onClose,
  entityHref,
  runsHref,
  freeWindow = null,
  onClearFreeWindow,
  todayKey,
  listenOnOpen = false,
}: AgentChatPanelProps) {
  const [prompt, setPrompt] = useState("");
  // O campo esvazia ao enviar: o que foi digitado fica guardado para voltar quando a API recusa por dado sensivel.
  const sentRef = useRef<{ sent: string; typed: string } | null>(null);
  const [activeCommand, setActiveCommand] = useState(0);
  // A vista da conversa: so ela, ou com o processo da IA (em paralelo quando ha largura; no lugar dela quando nao).
  const [pane, setPane] = useState<"chat" | "process">("chat");
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // O seletor de modelo fica sempre no pé do campo: no assistente da agenda e no modo modelo o pedido roda com a
  // escolha. A folha da escolha abre por cima da tela.
  const picker = useModelPicker(chat.model, { returnFocus: inputRef, onLeave: onClose });
  // Ao abrir o chat, volta a acompanhar os pedidos que ainda rodam (o hook não repete o que já mostra).
  useEffect(() => {
    void chat.recover();
  }, [chat.recover]);
  // A recusa por dado sensivel devolve a mensagem ao campo, para a pessoa corrigir; o que ela ja escreveu depois fica.
  useEffect(() => {
    const refused = chat.refused;
    if (!refused) return;
    const typed = sentRef.current?.sent === refused.sent ? sentRef.current.typed : refused.sent;
    setPrompt((current) => (current.trim() ? `${typed}\n${current}` : typed));
  }, [chat.refused]);
  /** Reenviada como estava, a mensagem recusada sai do campo, se a pessoa nao mexeu nela. */
  const retry = (errorId: string) => {
    const { refused } = chat;
    const error = chat.messages.find((message) => message.id === errorId);
    if (refused && error?.role === "error" && error.messageId === refused.id) {
      const typed = sentRef.current?.sent === refused.sent ? sentRef.current.typed : refused.sent;
      setPrompt((current) => (current === typed ? "" : current));
    }
    chat.retry(errorId);
  };
  const commandsId = useId();
  // Aberto pela pessoa, o chat ja monta ouvindo (se da para falar com a IA agora).
  const listensOnOpen = listenOnOpen && chat.ready && !chat.pending;
  const { supported: voiceSupported, listening, heard, error: voiceError, start, stop, cancel } = useSpeechRecognition({
    // Parar a onda com um toque transcreve para o campo; quem envia e a pessoa.
    onFinalTranscript: (transcript) => setPrompt((current) => (current ? `${current} ${transcript}` : transcript)),
    // Se a voz parar sozinha, o que foi dito segue para a IA.
    silenceMs: SILENCE_SEND_MS,
    onSilenceTranscript: (transcript) => sendSpokenRef.current(transcript),
    autoStart: listensOnOpen,
  });
  const sendSpokenRef = useRef<(transcript: string) => void>(() => {});
  // O microfone que abriu sozinho nao reclama: silencio ou permissao negada so
  // viram aviso quando foi a pessoa quem tocou na onda.
  const [quietVoice, setQuietVoice] = useState(listensOnOpen);
  // A sessão pode chegar depois de o painel abrir: o `autoStart` do hook só vale
  // no primeiro render, então a primeira vez que já dá para ouvir liga o
  // microfone (uma vez por abertura; parar na onda não o religa).
  const autoListenRef = useRef(false);
  // A primeira tecla é da pessoa: a partir dela o microfone não liga mais
  // sozinho (nem quando a sessão chega depois de o painel abrir).
  const userTypedRef = useRef(false);
  useEffect(() => {
    if (autoListenRef.current) return;
    if (userTypedRef.current) {
      autoListenRef.current = true;
      return;
    }
    if (!listenOnOpen || !chat.ready || chat.pending) return;
    autoListenRef.current = true;
    setQuietVoice(true);
    start();
  }, [listenOnOpen, chat.ready, chat.pending, start]);

  const lastMessage = chat.messages.at(-1);
  const lastMessageId = lastMessage?.id;
  const progressLabel = chat.pending ? pendingStepLabel(chat.messages, chat.pending) : undefined;
  // Os pedidos de aprovacao da conversa (ADR 0095): relidos quando um turno entra ou acaba. A falha ao ler so aparece onde um
  // turno espera a pessoa; a pergunta do Roteador (com opcoes) nunca e um pedido.
  const writes = useExternalWrites(chat.taskId ? { threadId: chat.taskId } : undefined, {
    refreshKey: `${lastMessageId ?? ""}:${chat.pending?.id ?? ""}`,
    expected: chat.messages.some((message) => message.role === "process" && message.request?.status === "waiting" && !message.request.options),
  });
  const writeCount = writes.requests.length;
  useSettledRuns(writes.requests, chat.followContinuation);
  // Rola ate o fim a cada mensagem nova, passo de progresso ou cartao que chega.
  useEffect(() => {
    void lastMessageId;
    void progressLabel;
    void writeCount;
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [lastMessageId, progressLabel, writeCount]);

  const view = chat.messages.length > 0 ? "conversation" : "home";

  // Aberto pela thread (spec 364, ticket 367): rola ate o turno da execucao pedida e o destaca, uma vez; "Responder" tambem
  // poe o foco no campo. Fica depois da rolagem ao fim, que roda na mesma abertura e nao pode desfazer esta. Sem o turno
  // entre os lidos, a conversa fica no fim.
  const { openTarget, consumeOpenTarget } = chat;
  const logRef = useRef<HTMLOListElement>(null);
  const [flashedTurn, setFlashedTurn] = useState<string | null>(null);
  useEffect(() => {
    if (!openTarget || view !== "conversation") return;
    const turn = openTarget.turnId
      ? [...(logRef.current?.querySelectorAll<HTMLElement>("[data-turn-id]") ?? [])].find((item) => item.dataset.turnId === openTarget.turnId)
      : undefined;
    if (turn) {
      turn.scrollIntoView?.({ block: "start" });
      setFlashedTurn(openTarget.turnId);
    }
    if (openTarget.focus) inputRef.current?.focus({ preventScroll: true });
    consumeOpenTarget();
  }, [openTarget, view, consumeOpenTarget]);
  useEffect(() => {
    if (!flashedTurn) return;
    const timer = window.setTimeout(() => setFlashedTurn(null), TURN_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashedTurn]);

  // Com a assinatura do Claude na conversa, a barra "/" oferece tambem os comandos do Claude Code (ADR 0037): a
  // mensagem com um deles vai ao `claude` como esta.
  // A mesma regra do envio: a conversa do modelo segue com o dela, a do assistente nele; outra rota abre com o seletor.
  const claudeActive = nextTurnIsClaudeCode({
    agentMode: chat.agentMode,
    route: chat.conversationRoute,
    conversationModel: chat.conversationModel,
    picked: picker.choice?.selection,
  });
  const slash = prompt.trimStart().startsWith("/");
  const claudeCommands = useClaudeCommands(chat.userId, claudeActive, slash);
  // Quem lê a próxima mensagem decide os comandos que ela pode levar (ADR 0106): as skills e os MCPs são dos agentes.
  const reader: CommandReader = chat.model.local || chat.conversation?.machine ? "local" : claudeActive ? "claude" : chat.agentMode ? "model" : "agents";
  const personCommands = personCommandsFor(usePersonCommands(chat.userId, slash && reader !== "local" && reader !== "claude").items, reader);
  // O que esta no campo: o texto digitado e, enquanto o microfone esta aberto, o que ja foi ouvido. O corte no limite e
  // feito aqui, e nao por `maxLength` nem ao guardar, para a tela saber que cortou e dizer.
  const written = listening && heard ? `${prompt ? `${prompt} ` : ""}${heard}` : prompt;
  const draft = written.slice(0, CHAT_TEXT_MAX_LENGTH);
  const cut = written.length > CHAT_TEXT_MAX_LENGTH;
  const appCommands = onCommand ? appCommandsFor({ signedIn: Boolean(chat.userId), modelMode: chat.agentMode === "model" }) : [];
  // `/projects ` e `/app_theme `: a lista vira a das escolhas do comando.
  const choosingFrom = listening ? undefined : choosingCommand(prompt, appCommands);
  const projects = useCommandProjects(chat.userId, choosingFrom?.chooses === "project");
  const commandMatches = listening ? [] : commandItems(prompt, { app: appCommands, person: personCommands, claude: claudeActive ? claudeCommands : [], projects: projects.items });
  const commandsOpen = commandMatches.length > 0 || choosingFrom !== undefined;
  // Com o pedido já sendo escrito a lista some; quem vai atender continua à vista, junto do campo.
  const calledCommand = listening || commandsOpen ? undefined : personCommandOf(prompt, personCommands);
  const highlighted = commandMatches[Math.min(activeCommand, commandMatches.length - 1)];
  const highlightedKey = highlighted?.key;
  // A lista do Claude Code e longa e rola: a linha marcada pelas setas fica sempre a vista.
  useEffect(() => {
    if (highlightedKey) document.getElementById(`${commandsId}-${highlightedKey}`)?.scrollIntoView?.({ block: "nearest" });
  }, [commandsId, highlightedKey]);
  const hasText = Boolean(draft.trim());
  const pendingId = chat.pending?.id;
  const choosing = !listening && pendingId !== undefined && choosingAgent(chat.messages, pendingId);
  /**
   * Na pergunta do Roteador da posição `index`: com o que ela foi respondida e, se ainda espera e nada está em andamento,
   * como tocar numa opção dela.
   */
  function questionAt(index: number) {
    const message = chat.messages[index];
    if (message?.role !== "process" || !message.request?.options) return undefined;
    const { id: conversation, status, runId } = message.request;
    const reply = replyText(chat.messages, index, pendingId);
    // Relida a conversa, a pergunta que um turno sem resposta fechou chega como concluída e segue aceitando resposta.
    const open = status === "waiting" || isSuccessRequestStatus(status);
    const waiting = reply === undefined && open && conversation === chat.taskId && !chat.readOnly && !chat.agentMode;
    const onAnswer = waiting && chat.ready && !chat.pending && runId
      ? (option: TurnOptionDto) => {
        if (listening) cancel();
        chat.answer(option.text, { runId, optionId: option.id });
      }
      : undefined;
    return { reply, waiting, onAnswer };
  }
  const questions = chat.messages.map((_, index) => questionAt(index));
  // Cada cartao fica no turno em que foi pedido; o de uma execucao que nao esta entre as mensagens fica no fim.
  const runIds = chat.messages.map((message) =>
    message.role === "process" ? message.request?.runId : message.role === "assistant" ? message.runId : undefined);
  const unplacedWrites = writes.requests.filter((request) => !runIds.includes(request.runId));
  // Com uma pergunta do Roteador em aberto, o campo convida a responder escrevendo.
  const asking = questions.some((question) => question?.waiting);
  const lastRole = chat.messages.at(-1)?.role;
  // Os icones de situacao so existem numa conversa que ja e tarefa `chat`, embaixo da ultima resposta e com o turno fechado.
  const showReview = !chat.pending && (lastRole === "assistant" || lastRole === "process");
  const state: HermesState = listening ? "listening" : chat.pending ? "thinking" : lastRole === "error" ? "error" : "idle";
  const statusText = listening ? "Ouvindo…"
    // Enquanto o pedido roda, a linha diz o passo em que o agente está (a conversa não mostra o andamento).
    : chat.pending ? `${pendingStepLabel(chat.messages, chat.pending)}…`
    : lastRole === "error" ? "Não deu certo"
    // O convite só existe antes da primeira mensagem: com a conversa parada a linha fica vazia, sem o robô.
    : view === "home" ? "Esperando o seu pedido"
    : "";
  const range = freeWindow ? windowRange(freeWindow) : null;
  // Os comandos da barra "/" moram na conversa: enquanto ha comandos a escolher, e ela que aparece.
  const shownPane = view === "conversation" && !commandsOpen ? pane : "chat";
  const traceSteps = chat.traces.at(-1)?.trace?.entries.length ?? 0;
  // Com a conversa à vista, a linha de status fica logo abaixo da última mensagem; no início, nos comandos e na
  // aba "Processo" ela volta para cima do campo.
  const statusInLog = view === "conversation" && !commandsOpen && shownPane === "chat";
  const statusLine = (
    <p className={`${field.status} ${styles.chatStatus}`} data-state={state} data-choosing={choosing || undefined} role="status" aria-live="polite">
      {choosing ? <ChoosingAgent /> : statusText ? (
        <>
          <HermesMark state={state} plain />
          <span className={chat.pending && !listening ? styles.chatStep : undefined}>{statusText}</span>
        </>
      ) : null}
    </p>
  );

  /** Envia o que foi digitado ou dito, com a janela livre quando ha uma, e guarda o original. */
  function sendDraft(typed: string): boolean {
    const sent = freeWindow ? messageWithWindow(freeWindow, typed) : typed;
    if (!chat.send(sent)) return false;
    sentRef.current = { sent: sent.trim(), typed };
    return true;
  }

  function updatePrompt(value: string) {
    // Quem voltou a escrever seguiu adiante: a folha que ainda esperava a lista não abre por cima.
    if (value && picker.waiting) picker.close();
    setPrompt(value);
    setActiveCommand(0);
  }

  /** A folha da escolha do modelo (o campo não o mostra). Sem provedor ligado, o campo já explica e leva a Configurações. */
  function openModelPicker() {
    updatePrompt("");
    picker.show();
  }

  function runCommand(target: AppChatCommand, argument: string) {
    if (target.sends) {
      // `/modelo` e `/app` quem entende é o envio do chat: digitados inteiros, com o que veio depois deles.
      const typed = isWholeCommand(draft, { kind: "app", key: target.id, command: target }) ? draft : `/${target.slug}`;
      if (chat.send(typed)) updatePrompt("");
      return;
    }
    if (target.id === "model") {
      openModelPicker();
      return;
    }
    updatePrompt("");
    if (target.id === "new") {
      chat.startNewConversation();
      setPrompt(argument);
    } else {
      onCommand?.(target.id, argument);
    }
  }

  /** Completa a linha no campo (`/tdd `, `/app_theme `), para o que vem depois; quem envia é a pessoa. */
  function completeCommand(item: CommandItem) {
    updatePrompt(completedCommand(item));
    inputRef.current?.focus();
  }

  /** O toque numa linha: o comando do app roda, ou mostra as escolhas dele; o que vai como mensagem se completa. */
  function chooseCommand(item: CommandItem) {
    if (item.kind === "option") runCommand(item.command, item.option.value);
    else if (item.kind === "app" && !item.command.chooses) runCommand(item.command, parseCommand(draft)?.argument ?? "");
    else completeCommand(item);
  }

  function submit() {
    // Enter na lista vale pela linha marcada; o comando da mensagem, já digitado inteiro, segue como mensagem.
    if (highlighted && !((highlighted.kind === "person" || highlighted.kind === "claude") && isWholeCommand(draft, highlighted))) {
      chooseCommand(highlighted);
      return;
    }
    // Um tema ou um projeto que não existe não vira mensagem.
    if (!hasText || choosingFrom) return;
    // Ditado, o `/model` não passa pela lista; também aí ele abre a folha em vez de virar mensagem.
    if (isModelCommand(draft)) {
      if (listening) cancel();
      openModelPicker();
      return;
    }
    if (sendDraft(draft)) {
      // Enviar o que foi dito fecha o microfone: o pedido ja foi.
      if (listening) cancel();
      updatePrompt("");
      onClearFreeWindow?.();
    }
  }

  // Sem texto que vire comando e sem a IA ocupada, a fala vai direto; senao, cai no campo.
  // Depois da resposta o microfone fica desligado: quem quer falar de novo toca na onda.
  sendSpokenRef.current = (transcript) => {
    // "para", "chega": a fala que manda parar nao vira pedido.
    if (isStopSpeech(transcript)) return;
    const text = prompt ? `${prompt} ${transcript}` : transcript;
    // Cortado, o que foi dito nao vai sozinho: cai no campo, com o aviso.
    if (text.length <= CHAT_TEXT_MAX_LENGTH && !parseCommand(text) && sendDraft(text)) {
      updatePrompt("");
      onClearFreeWindow?.();
      return;
    }
    updatePrompt(text);
  };

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // A primeira tecla é da pessoa: o microfone para e o que já foi ouvido vira
    // texto, para a tecla chegar ao campo em vez de se perder com a fala.
    userTypedRef.current = true;
    if (listening) {
      updatePrompt(heard ? `${prompt ? `${prompt} ` : ""}${heard}` : prompt);
      cancel();
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
      return;
    }
    if (commandMatches.length === 0) return;
    if (event.key === "Tab" && !event.shiftKey && highlighted && completedCommand(highlighted) !== draft) {
      event.preventDefault();
      completeCommand(highlighted);
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    setActiveCommand((index) => (Math.min(index, commandMatches.length - 1) + step + commandMatches.length) % commandMatches.length);
  }

  const controls = (
    <>
      {voiceSupported ? (
        <button
          type="button"
          className={field.voice}
          onClick={listening ? stop : () => { setQuietVoice(false); start(); }}
          disabled={!chat.ready || chat.readOnly || Boolean(chat.pending)}
          aria-pressed={listening}
          aria-label={listening ? "Parar de transcrever" : "Transcrever o que eu disser"}
        >
          <HermesGlyph />
        </button>
      ) : null}
      {chat.pending?.requestId && !chat.readOnly ? (
        // Com o pedido aceito pela API, a seta vira o quadrado que o cancela: a conversa não tem mais a caixa de processo.
        // O chat local só se cancela no computador dele (a API responde 409).
        <button type="button" className={field.send} data-stop onClick={chat.cancel} aria-label="Cancelar pedido">
          <Square aria-hidden fill="currentColor" />
        </button>
      ) : (
        <button type="submit" className={field.send} aria-label={chat.pending ? "Aguardando a resposta" : "Enviar mensagem"} disabled={!chat.ready || chat.readOnly || Boolean(chat.pending) || (!hasText && !highlighted)}>
          <ArrowUp aria-hidden />
        </button>
      )}
    </>
  );

  return (
    <div className={styles.assistantPanel} data-chat-view={view}>
      {/* O topo: o link das Execuções (o ícone do robô) na ponta esquerda, o nome de quem responde no centro, como
          o "Tarefa" do detalhe, e o "+" da conversa nova no canto direito. Expandir e fechar só existem na largura do
          computador (no celular o painel ocupa a tela e fecha pela barra). */}
      <div className={styles.chatHeader}>
        <ExecutionsLink href={runsHref} onOpen={onClose} />
        <h2 className={styles.chatLive}>{responderName(chat)}</h2>
        <div className={styles.chatHeaderActions}>
          <button type="button" className={styles.chatIconButton} onClick={chat.startNewConversation} disabled={view === "home"} aria-label="Nova conversa">
            <Plus aria-hidden />
          </button>
          {onToggleExpanded ? (
            <button type="button" className={styles.chatIconButton} data-chat-control onClick={onToggleExpanded} aria-label={expanded ? "Recolher para o painel" : "Expandir para tela inteira"}>
              {expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
            </button>
          ) : null}
          {onClose ? (
            <button type="button" className={styles.chatIconButton} data-chat-control onClick={onClose} aria-label="Fechar o chat">
              <X aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <OtherConversations conversations={chat.others} onOpen={(id) => requestHubOpen({ conversation: { id } })} />

      {view === "conversation" ? (
        <fieldset className={styles.chatPanes} aria-label="Vista do chat">
          <button type="button" aria-pressed={pane === "chat"} onClick={() => setPane("chat")}>Conversa</button>
          <button type="button" aria-pressed={pane === "process"} onClick={() => setPane("process")}>
            Processo
            {traceSteps > 0 ? <span className={styles.chatPaneCount} data-running={Boolean(chat.pending)}>{traceSteps}</span> : null}
          </button>
        </fieldset>
      ) : null}

      <div className={styles.chatSplit} data-pane={shownPane}>
      <div className={styles.chatBody}>
        {commandsOpen ? (
          <CommandList id={commandsId} items={commandMatches} highlighted={highlighted} choosing={choosingFrom} projects={projects} onChoose={chooseCommand} />
        ) : view === "home" ? (
          <div className={styles.assistantWelcome}>
            <h2>{range ? `O que vamos fazer das ${range.start} às ${range.end}?` : "O que vamos fazer?"}</h2>
            {signedOut && <p>Entre na sua conta para conversar com a IA.</p>}
            {/* Com uma janela anexada a pergunta já é o convite: os atalhos de criar saem. */}
            {onCommand && !freeWindow ? (
              <fieldset className={styles.createActions} aria-label="Criar, pesquisar e ajustar">
                {HUB_SHORTCUTS.map((item) => {
                  const Icon = COMMAND_ICONS[item.id];
                  return (
                    <button type="button" key={item.id} onClick={() => onCommand(item.id, "")}>
                      <Icon aria-hidden />
                      {item.label}
                    </button>
                  );
                })}
              </fieldset>
            ) : null}
          </div>
        ) : (
          <>
            <ol ref={logRef} className={styles.chatLog} role="log" aria-live="polite" aria-label="Conversa com a IA">
              {chat.messages.map((message, index) => (
                <Fragment key={message.id}>
                <ChatBubble
                  reply={questions[index]?.reply}
                  awaiting={questions[index]?.waiting}
                  onAnswer={questions[index]?.onAnswer}
                  message={message}
                  flashed={message.id === flashedTurn}
                  onChoose={message.id === lastMessageId && chat.ready && !chat.readOnly && !chat.pending ? chat.send : undefined}
                  onRetry={chat.pending ? undefined : retry}
                  entityHref={entityHref}
                  onOpenEntity={onClose}
                  companies={chat.model.options?.companies ?? []}
                  userId={chat.userId ?? undefined}
                />
                <TurnExternalWrites requests={writes.requests.filter((request) => request.runId === runIds[index])} onDecide={writes.decide} />
                </Fragment>
              ))}
              <TurnExternalWrites requests={unplacedWrites} onDecide={writes.decide} />
              {writes.failed && writeCount === 0 ? <li><ExternalWritesFailure onRetry={() => void writes.reload()} /></li> : null}
              {showReview && chat.review ? <ReviewMarks choice={chat.review} onToggle={(tapped) => void chat.toggleReview(tapped)} /> : null}
            </ol>
            {statusInLog ? statusLine : null}
            <div ref={endRef} />
          </>
        )}
      </div>
      {shownPane === "process" ? (
        <div className={styles.chatProcess}>
          <AgentTrace traces={chat.traces} />
        </div>
      ) : null}
      </div>

      <div className={styles.chatField}>
        {voiceError && !quietVoice && <p className={styles.hubComposerHint}>{voiceError}</p>}
        {cut ? <p className={styles.hubComposerHint} role="alert">{CHAT_TEXT_CUT_NOTICE}</p> : null}
        {chat.readOnly ? <p className={styles.hubComposerHint}>{LOCAL_READ_ONLY_TEXT}</p> : null}
        {chat.conversation?.machine ? <p className={styles.hubComposerHint}>{LOCAL_CHAT_NOTE}</p> : null}
        {chat.model.status === "off" && chat.userId && !chat.readOnly ? (
          <p className={styles.hubComposerHint} data-model-off>
            {chatOffText(chat.model.free)}{" "}
            <Link href={modelSettingsHref(chat.userId)} className={styles.chatConfigLink} onClick={onClose}>{MODEL_SETTINGS_LINK_TEXT}</Link>
          </p>
        ) : null}
        {statusInLog ? null : statusLine}
        {calledCommand ? <CommandOwners command={calledCommand} /> : null}
        <HermesComposer
          model={picker}
          onSubmit={submit}
          controls={controls}
          context={freeWindow && range ? (
            <div className={`${field.context} ${styles.chatWindow}`}>
              <span className={field.contextIcon} aria-hidden><Plus /></span>
              <span className={field.contextText}>
                <span>Janela livre · {todayKey && freeWindow.dayKey === todayKey ? "hoje" : briefDate(freeWindow.dayKey)}</span>
                <span>{range.start} — {range.end}</span>
              </span>
              <span className={styles.chatWindowDuration} aria-hidden>
                {freeWindow.minutes >= 60 ? <>{Math.floor(freeWindow.minutes / 60)}<small>h</small></> : null}
                {freeWindow.minutes % 60 > 0 ? <>{freeWindow.minutes % 60}<small>min</small></> : null}
              </span>
              <button type="button" className={styles.chatIconButton} onClick={onClearFreeWindow} aria-label="Tirar a janela livre do pedido"><X aria-hidden /></button>
            </div>
          ) : null}
        >
          <textarea
            ref={inputRef}
            className={field.input}
            rows={1}
            aria-label="Mensagem para a IA"
            aria-controls={commandMatches.length > 0 ? commandsId : undefined}
            aria-activedescendant={highlighted ? `${commandsId}-${highlighted.key}` : undefined}
            value={draft}
            onChange={(event) => {
              // Quem digita assume o campo: a primeira tecla desliga o microfone
              // e o que ja estava escrito (ouvido ou nao) fica como texto.
              userTypedRef.current = true;
              if (listening) cancel();
              updatePrompt(event.target.value);
            }}
            onKeyDown={onKeyDown}
            placeholder={chat.readOnly ? "Conversa só para leitura" : asking ? REPLY_TEXTS.writeYourOwn : freeWindow ? "Diga o que quer fazer nesse tempo" : "Diga ou escreva o que precisa"}
            autoComplete="off"
            enterKeyHint="send"
            disabled={!chat.ready || chat.readOnly}
          />
        </HermesComposer>
      </div>
    </div>
  );
}

/**
 * Leva à lista de Execuções (as threads, ADR 0045) e fecha o painel: é o link que ocupa o lugar do antigo ícone de check no
 * topo à esquerda. Sem endereço (o mockup, sem usuário) o botão fica no lugar, desabilitado.
 */
function ExecutionsLink({ href, onOpen }: { href: string | undefined; onOpen?: () => void }) {
  const className = `${styles.chatIconButton} ${styles.chatTask}`;
  if (!href) {
    return (
      <button type="button" className={className} disabled aria-label="Execuções">
        <RunsNavIcon />
      </button>
    );
  }
  return (
    <Link href={href} className={className} aria-label="Execuções" onClick={onOpen}>
      <RunsNavIcon />
    </Link>
  );
}

/**
 * Revisada e Guardada, embaixo da última resposta, à direita (canvas "Dois ícones sob a resposta"): só o ícone, sem círculo
 * nem borda, alvo de 44 px. Uma conversa tem uma situação só, então ligar um desliga o outro; tocar no ligado desliga os
 * dois (a conversa fica para revisar). Ligado é `brand-accent`; desligado, `faint`.
 */
function ReviewMarks({ choice, onToggle }: { choice: TaskSituation; onToggle: (tapped: "reviewed" | "bookmarked") => void }) {
  return (
    <li className={styles.chatReview} role="presentation">
      <fieldset aria-label="Situação da conversa">
        <button type="button" className={styles.chatMark} aria-pressed={choice === "reviewed"} aria-label="Revisada" onClick={() => onToggle("reviewed")}>
          <TaskSituationGlyph situation="reviewed" size={20} className={styles.chatMarkGlyph} decorative />
        </button>
        <button type="button" className={styles.chatMark} aria-pressed={choice === "bookmarked"} aria-label="Guardar" onClick={() => onToggle("bookmarked")}>
          <TaskSituationGlyph situation="bookmarked" size={20} className={styles.chatMarkGlyph} decorative />
        </button>
      </fieldset>
    </li>
  );
}

interface ChatBubbleProps {
  message: AgentChatMessage;
  onRetry?: (id: string) => void;
  /** Envia a alternativa escolhida numa resposta; ausente quando a resposta ja nao espera escolha. */
  onChoose?: (choice: string) => void;
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
  onOpenEntity?: () => void;
  /** Os modelos por empresa: dão os nomes no rodapé da resposta. */
  companies: readonly ModelCompanyDto[];
  /** Na pergunta do Roteador: o texto com que foi respondida, se ainda espera aqui e o toque numa opção. */
  reply?: string;
  awaiting?: boolean;
  onAnswer?: (option: TurnOptionDto) => void;
  /** O turno que a thread pediu: a fala da pessoa dele pisca uma vez. */
  flashed?: boolean;
  /** Para o cartão da tarefa agendada levar à thread dela. */
  userId?: string;
}

/**
 * Uma fala da conversa (canvas "Chat com o Hermes — conversa limpa", opção B). A fala do assistente é só o texto: sem o
 * robô e o nome sobre ela, sem copiar e sem o atalho dos passos embaixo. Os passos do Hermes e do modelo
 * (`agent-steps`) e o andamento de um pedido por passos não entram aqui: ficam na aba "Processo".
 */
function ChatBubble({ message, onRetry, onChoose, entityHref, onOpenEntity, companies, reply, awaiting, onAnswer, flashed = false, userId }: ChatBubbleProps) {
  if (message.role === "user") {
    return (
      // O id da fala da pessoa e o `clientMessageId` do turno: e por ele que a thread leva a execucao ao ponto da conversa.
      <li className={styles.chatBubble} data-role="user" data-turn-id={message.id} data-highlighted={flashed ? "true" : undefined}>
        <p>{message.text}</p>
      </li>
    );
  }

  if (message.role === "assistant") {
    const footer = message.model ? replyFooter(companies, message.model, message.local) : undefined;
    return (
      <li className={styles.chatBubble} data-role="assistant">
        {/* A resposta de um modelo nao tem agente: quem respondeu e a Conversa. Os avisos do app nao dizem quem. */}
        {message.model ? <ReplyHeader {...replierOf({})} project={message.project} /> : null}
        <ChatAnswer text={message.text} onChoose={onChoose} />
        <EntityRows entities={message.entities} entityHref={entityHref} onOpenEntity={onOpenEntity} />
        <ScheduledTaskCards tasks={message.scheduledTasks ?? []} userId={userId} onOpen={onOpenEntity} />
        {footer ? <ModelFooter text={footer} /> : null}
      </li>
    );
  }

  if (message.role === "process") {
    return (
      <ProcessAnswer
        request={message.request}
        entityHref={entityHref}
        onOpenEntity={onOpenEntity}
        onChoose={onChoose}
        companies={companies}
        reply={reply}
        awaiting={awaiting}
        onAnswer={onAnswer}
        userId={userId}
      />
    );
  }

  if (message.role === "agent-steps") return null;

  return (
    <li className={styles.chatBubble} data-role="error">
      <p>{message.text}</p>
      {isModelSettingsFailure(message.failureCode) && userId ? (
        <Link href={modelSettingsHref(userId, message.failureCode)} className={styles.chatConfigLink} onClick={onOpenEntity}>{MODEL_SETTINGS_LINK_TEXT}</Link>
      ) : null}
      {onRetry && message.retryText && (
        <button type="button" onClick={() => onRetry(message.id)}>
          {message.failureCode === "sensitive_data" ? <Send aria-hidden /> : <RotateCcw aria-hidden />}
          {message.failureCode === "sensitive_data" ? SENSITIVE_DATA_SEND_ANYWAY : "Tentar de novo"}
        </button>
      )}
    </li>
  );
}
