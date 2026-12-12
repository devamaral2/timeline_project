import { type AgentsStore, TRANSCRIPTION_PLACING_PHASE, TRANSCRIPTION_RUN_KIND } from "@repo/agents/store";

/** Quanto tempo uma execucao `transcription` pode ficar em `placing`: gravar o documento leva milissegundos, 10 minutos e queda. */
export const PLACING_STALE_AFTER_MS = 10 * 60 * 1000;

/**
 * Uma varredura, com o relogio injetado: a execucao `transcription` que ficou em `placing` por 10 minutos (a queda veio
 * entre abrir a execucao e gravar o documento, D11 da #354) sai da fila como cancelada. A que espera o servico local
 * (`awaiting_transcription`) pode esperar horas, com o servico desligado, e nao e tocada. O pedido repetido depois abre a
 * execucao seguinte do mesmo video no dia.
 */
export class SweepPlacingTranscriptionRunsUseCase {
  constructor(
    private readonly store: AgentsStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<{ cancelled: number }> {
    const idleSince = new Date(this.clock().getTime() - PLACING_STALE_AFTER_MS);
    let cancelled = 0;
    for (const run of await this.store.runs.listIdle({ kind: TRANSCRIPTION_RUN_KIND, idleSince })) {
      if (run.phase !== TRANSCRIPTION_PLACING_PHASE) continue;
      // O job a segura na fila: sai dela na hora, e a execucao fecha junto.
      const outcome = await this.store.jobs.requestCancel(run.id, run.userId, { immediate: true });
      if (outcome === "cancelled") cancelled++;
    }
    return { cancelled };
  }
}
