import type { LocalChatReport, LocalChatReportResult, LocalChatTurnStatus, LocalProgram } from "@repo/contracts";

/** O que a API sabe de uma conversa local para decidir se ela pode ser continuada de longe (ADR 0093). */
export interface LocalConversationState {
  conversationId: string;
  program: LocalProgram;
  /** O id da sessao no programa: o que o `LocalChatStore` do computador usa. */
  sessionId: string;
  /** O computador que guarda o historico; ausente na conversa que nao nasceu de um `local-model` relatado com ele. */
  machineId: string | null;
  projectId: string | null;
  openTurn?: { id: string; status: LocalChatTurnStatus };
}

/**
 * A conversa com um programa da maquina da pessoa como a API a guarda (ADR 0032 e S24 da #354): uma conversa `kind=local`
 * do `agents.db`, identificada pelo programa e pela sessao dele, e uma execucao `local-chat-turn` por turno. A API so a registra:
 * sem job, sem worker, sem fila. Quem fecha o turno cujo desktop sumiu e a varredura do worker.
 */
export interface LocalChats {
  /**
   * Relata o estado: a primeira vez da sessao naquele programa cria a conversa no projeto do relato (obrigatorio nela, de outro usuario e
   * `ProjectNotFoundError`); as seguintes acrescentam os turnos novos e levam o turno aberto adiante pela tabela de
   * transicoes. Um turno que a API ja tem fechado nunca e reaberto, e um que nao vem no corpo nunca e apagado. Todo relato,
   * ate o que nao muda nada, renova o sinal de vida do turno aberto e o da conversa. O texto ja chega sem segredos.
   */
  report(input: { userId: string; sessionId: string; report: LocalChatReport }): Promise<LocalChatReportResult>;
  /** A conversa local do usuario pelo id publico (o da tarefa `chat`); `undefined` se nao existe, e de outro usuario ou nao e local. */
  conversationOf(input: { userId: string; conversationId: string }): Promise<LocalConversationState | undefined>;
  /**
   * Fecha o turno aberto de um `local-model` pela API, sem o computador: `cancelled` guarda o rascunho como resposta e `failed`
   * guarda `text` (o motivo, legivel) como resposta. Devolve o status que o turno ficou (o que ja estava fechado nao muda).
   */
  closeTurn(input: {
    userId: string; conversationId: string; turnId: string; status: "cancelled" | "failed"; text?: string;
  }): Promise<LocalChatTurnStatus | undefined>;
}
