import type { AgentTaskStatus, AgentTraceDto, ArtifactType, ModelSelection, RequestDto } from "@repo/contracts";
import type { ChatAgent } from "./chat-mode-command";
import type { HermesStep } from "./hermes-steps";

/** Um registro que a resposta tocou, como a conversa o mostra: o `kind` é o da tela (tarefa ou nota). */
export interface AgentChatEntityRef {
  kind: "task" | "note";
  id: string;
  change: "created" | "updated" | "deleted";
  label?: string;
  /** Só quando `kind === "note"` e veio de um artefato tipado. */
  artifactType?: ArtifactType;
}

/** O rastro sem o `route`: o da rota por passos, o do Hermes e o do modelo falam a mesma forma. */
export type AgentTraceView = Omit<AgentTraceDto, "route">;

export type AgentChatMessage =
  /** `at` e a hora em que a mensagem foi enviada (ISO): a conversa a mostra na faixa da pessoa. */
  | { id: string; role: "user"; text: string; failed?: boolean }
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
 * Quem responde um turno que nao e do assistente da agenda: um agente de modo (`hermes`, `model`) ou o Claude Code da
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
  /** O perfil de agente que atendeu o pedido (spec #321); ausente enquanto o servidor não o disse. */
  agent?: string;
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
 * A conversa (tarefa `chat`) que o chat abriu pelo detalhe: `model` e o que a
 * conversa fixou no modo modelo (o nome dele e o titulo do chat).
 */
export interface AgentChatConversation {
  id: string;
  title: string;
  model?: ModelSelection;
  /** Chat local (rota `local`, ADR 0032): a conversa so se le aqui; o campo fica desligado. */
  local?: true;
}
