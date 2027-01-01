import type { LocalChatReport, LocalChatReportResult } from "@repo/contracts";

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
}
