import type { LocalChatReport, LocalChatReportResult } from "@repo/contracts";

/**
 * A conversa com o Claude Code da maquina da pessoa como a API a guarda (ADR 0032): uma tarefa `chat` de rota `local`,
 * identificada pela sessao do Claude Code. A API so a registra: sem job, sem worker, sem fila.
 */
export interface LocalChats {
  /**
   * Relata o estado: a primeira vez da sessao cria a tarefa `chat` no projeto do relato (obrigatorio nela, de outro
   * usuario e `ProjectNotFoundError`); as seguintes acrescentam os turnos novos e levam o turno aberto adiante pela
   * tabela de transicoes. Um turno que a API ja tem fechado nunca e reaberto, e um que nao vem no corpo nunca e apagado.
   * Todo relato, ate o que nao muda nada, renova o sinal de vida da conversa. O texto ja chega sem segredos.
   */
  report(input: { userId: string; sessionId: string; report: LocalChatReport }): Promise<LocalChatReportResult>;

  /**
   * Fecha como `interrupted` o turno aberto das conversas sem relato desde `silentSince`. O fim do turno e o do ultimo
   * relato. Devolve quantas conversas fechou.
   */
  interruptStale(silentSince: Date): Promise<number>;
}
