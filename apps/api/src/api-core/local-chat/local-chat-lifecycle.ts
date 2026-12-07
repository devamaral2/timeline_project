import type { LocalChats } from "./local-chats";

/**
 * O ciclo de vida do chat local (ADR 0032): o turno aberto de uma conversa cujo desktop sumiu (computador desligado,
 * app fechado, rede fora) vira interrompido. Os prazos ficam aqui, em constantes.
 */

/**
 * Um turno local aberto sem nenhum relato (o desktop manda um sinal de vida periodico enquanto o turno esta aberto) por
 * tanto tempo foi interrompido. O desktop deve relatar bem antes disto (a cada ~1 minuto).
 */
export const LOCAL_CHAT_STALE_AFTER_MS = 5 * 60 * 1000;

/** De quanto em quanto tempo a varredura roda no processo da API. */
export const LOCAL_CHAT_SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * A varredura do ciclo de vida, com o relogio injetado: fecha os turnos locais abertos sem sinal de vida. Roda a cada
 * `LOCAL_CHAT_SWEEP_INTERVAL_MS` (a primeira um intervalo depois de a API subir, como a do deploy).
 */
export class SweepLocalChatsUseCase {
  constructor(
    private readonly chats: Pick<LocalChats, "interruptStale">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<{ interrupted: number }> {
    const interrupted = await this.chats.interruptStale(new Date(this.clock().getTime() - LOCAL_CHAT_STALE_AFTER_MS));
    return { interrupted };
  }
}
