import type { AgentTraceDto, AnswerToInput, ArtifactType, LocalResponderDto, ModelSelection, ProjectDto, RequestScheduledTaskDto, RequestStatus, TurnCacheSummaryDto, TurnResponderDto } from "@repo/contracts";
import type { ChatFailureCode } from "./chat-failures";
import type { ChatAgent } from "./chat-mode-command";
import type { AgentChatStep } from "./agent-chat-steps";
import type { ChatTurnView } from "./chat-turns";

/** Um registro que a resposta tocou, como a conversa o mostra: o `kind` é o da tela (tarefa ou nota). */
export interface AgentChatEntityRef {
  kind: "task" | "note";
  id: string;
  change: "created" | "updated" | "deleted";
  label?: string;
  /** Só quando `kind === "note"` e veio de um artefato tipado. */
  artifactType?: ArtifactType;
}

/** O rastro sem o `route`: o da rota por passos e o do modelo falam a mesma forma. */
export type AgentTraceView = Omit<AgentTraceDto, "route">;

export type AgentChatMessage =
  /** `allowSensitive`: a pessoa leu o aviso de dado sensivel e enviou mesmo assim; o reenvio depois de uma falha leva o mesmo. */
  | { id: string; role: "user"; text: string; failed?: boolean; answerTo?: AnswerToInput; allowSensitive?: true }
  /**
   * `model` e quem atendeu a resposta (o rodape dela), `project` o projeto da conversa (ao lado do nome) e `local`, no chat local,
   * o programa do computador. Os avisos do proprio app nao tem nenhum dos tres.
   */
  | { id: string; role: "assistant"; text: string; entities: AgentChatEntityRef[]; scheduledTasks?: RequestScheduledTaskDto[]; model?: TurnResponderDto; project?: ProjectDto; local?: LocalResponderDto; runId?: string }
  /**
   * `messageId` é o id da mensagem que falhou (o que a API guarda como `clientMessageId`). `reuseMessageId`
   * diz se "Tentar de novo" reenvia com o mesmo id (a API devolve o pedido que já aceitou) ou abre um novo. Com `failureCode` `sensitive_data`, reenviar
   * é "Enviar mesmo assim".
   */
  | { id: string; role: "error"; text: string; retryText: string; messageId: string; reuseMessageId: boolean; failureCode?: ChatFailureCode }
  /** A caixa de processo (ADR 003): `null` ate o servidor responder o primeiro estado. Nao entra no historico. */
  | { id: string; role: "process"; request: ChatTurnView | null }
  /**
   * Os passos do modelo (ferramentas e pensamentos), ao vivo e depois do fim do turno. Nao entra no
   * historico.
   */
  | { id: string; role: "agent-steps"; steps: AgentChatStep[]; running: boolean };

/**
 * Quem responde um turno que nao e do assistente da agenda: o agente de modo (`model`) ou o Claude Code da
 * maquina de origem (`local`, ADR 0032), que o chat so le: nao e um modo em que se escreve.
 */
export type AnswerAgent = ChatAgent | "local";

/**
 * O rastro de um pedido, para a aba "Processo": um por pedido enviado, na ordem da conversa. `trace` fica
 * `null` ate o servidor responder o primeiro estado (ou quando ele nao manda rastro).
 */
export interface AgentChatTrace {
  /** O id da mensagem do usuario. */
  id: string;
  request: string;
  route: "steps" | AnswerAgent;
  running: boolean;
  trace: AgentTraceView | null;
  cache?: TurnCacheSummaryDto;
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
  status: RequestStatus;
}

/**
 * O que o pedido de abrir a conversa quis alem dela (spec 364, ticket 367): `runId` e a execucao da thread cujo turno o
 * chat rola e destaca; `focus` poe o foco no campo de mensagem ("Responder"). Sem nenhum dos dois, a conversa abre no fim.
 */
export interface ChatOpenOptions {
  runId?: string;
  focus?: boolean;
  /** Rele a conversa mesmo que ja esteja na tela (ela mudou em outro lugar). */
  reload?: boolean;
}

/**
 * O que a tela faz uma vez depois de abrir a conversa: rolar ate o turno e destaca-lo (`turnId`; `null` quando a execucao
 * nao esta entre os turnos lidos, e a conversa fica no fim) e, com `focus`, focar o campo. `nonce` distingue um pedido do
 * outro sobre a mesma conversa.
 */
export interface ChatOpenTarget {
  turnId: string | null;
  focus: boolean;
  nonce: number;
}

/**
 * A conversa (tarefa `chat`) que o chat abriu pelo detalhe: `model` e o que a
 * conversa fixou no modo modelo (o nome dele e o titulo do chat).
 */
export interface AgentChatConversation {
  id: string;
  title: string;
  model?: ModelSelection;
  /** Chat local (rota `local`, ADR 0032): a conversa so se le aqui; o campo fica desligado. */
  local?: true;
  /** No chat local, o programa do computador que respondeu. */
  responder?: LocalResponderDto;
  /**
   * Na conversa com o modelo de um computador ligado (ADR 0093): o computador que guarda o histórico dela. Com ele a conversa
   * continua pelo web; sem ele (desligado, removido, outro programa) só se lê.
   */
  machine?: { id: string };
}
