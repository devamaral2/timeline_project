import type { AgentsStore } from "@repo/agents/store";

/** Quanto tempo uma execucao `save-content` pode ficar `running`: uma gravacao leva milissegundos, 10 minutos e queda. */
export const SAVED_CONTENT_STALE_AFTER_MS = 10 * 60 * 1000;

/** O erro da execucao fechada pela varredura: fixo, porque `agent_runs.error` chega ao cliente. */
export const SAVED_CONTENT_INTERRUPTED_MESSAGE = "The content save was interrupted";

/**
 * Uma varredura, com o relogio injetado: as execucoes `save-content` abertas sem sinal de vida por 10 minutos viram
 * `failed` com a fase `interrupted`, no instante do ultimo sinal. `ifIdleSince` confere de novo dentro da transacao: a
 * execucao que fechou entre a lista e o fim nao e tocada.
 */
export class SweepSavedContentRunsUseCase {
  constructor(
    private readonly store: AgentsStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<{ interrupted: number }> {
    const idleSince = new Date(this.clock().getTime() - SAVED_CONTENT_STALE_AFTER_MS);
    let interrupted = 0;
    for (const run of await this.store.runs.listIdle({ kind: "save-content", idleSince })) {
      const settled = await this.store.settleRun(run.id, {
        status: "failed",
        phase: "interrupted",
        error: SAVED_CONTENT_INTERRUPTED_MESSAGE,
        finishedAt: run.updatedAt,
        ifIdleSince: idleSince,
      });
      if (settled?.settled) interrupted++;
    }
    return { interrupted };
  }
}
