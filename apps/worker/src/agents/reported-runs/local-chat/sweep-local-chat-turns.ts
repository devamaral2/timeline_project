import type { AgentsStore } from "@repo/agents/store";

/** O tipo da execucao de um turno do chat local (`agent_runs.kind`), o mesmo do contrato. */
export const LOCAL_CHAT_TURN_KIND = "local-chat-turn";

/**
 * Um turno local aberto sem nenhum relato (o desktop manda um sinal de vida periodico enquanto o turno esta aberto) por
 * tanto tempo foi interrompido. O desktop relata bem antes disto (a cada ~1 minuto).
 */
export const LOCAL_CHAT_STALE_AFTER_MS = 5 * 60 * 1000;

/** De quanto em quanto tempo a varredura roda. */
export const LOCAL_CHAT_SWEEP_INTERVAL_MS = 60 * 1000;

/** O motivo gravado no turno que a varredura fecha: o desktop sumiu, nao o turno falhou. */
export const LOCAL_CHAT_INTERRUPTED_ERROR = "unavailable: the desktop stopped reporting this turn";

/**
 * Uma varredura, com o relogio injetado: fecha como interrompido o turno local aberto (`queued` ou `running`) sem sinal de
 * vida (`updated_at`) desde o prazo. A interrompida e `failed` com a fase `interrupted`, e o fim e o do ultimo relato (o
 * ultimo instante em que se soube que o turno vivia). Um relato que chega entre a lista e o fim mantem o turno vivo:
 * `ifIdleSince` confere de novo dentro da transacao.
 */
export class SweepLocalChatTurnsUseCase {
  constructor(
    private readonly store: AgentsStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<{ interrupted: number }> {
    const silentSince = new Date(this.clock().getTime() - LOCAL_CHAT_STALE_AFTER_MS);
    let interrupted = 0;
    for (const run of await this.store.runs.listIdle({ kind: LOCAL_CHAT_TURN_KIND, idleSince: silentSince })) {
      const settled = await this.store.settleRun(run.id, {
        status: "failed",
        phase: "interrupted",
        error: LOCAL_CHAT_INTERRUPTED_ERROR,
        finishedAt: run.updatedAt,
        ifIdleSince: silentSince,
      });
      if (settled?.settled) interrupted++;
    }
    return { interrupted };
  }
}
