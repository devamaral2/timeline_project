import type { AgentsStore } from "@repo/agents/store";
import { deployRunSnapshotSchema } from "@repo/contracts/schemas";
import { DEPLOY_INTERRUPTED_CONCLUSION, DEPLOY_LOG_RETENTION_MS, DEPLOY_STALE_AFTER_MS, interruptedSnapshot } from "@repo/domain";
import { removeOutsideContent } from "./remove-outside-content";

/** O tipo da execucao do pipeline de deploy (`agent_runs.kind`). */
const DEPLOY_RUN_KIND = "deploy";

/**
 * Uma varredura, com o relogio injetado: fecha as execucoes `deploy` paradas e apaga o texto dos logs vencidos. A
 * interrompida e `failed` com a fase `interrupted`, o fim e o do ultimo relato (o ultimo instante em que se soube que a
 * execucao vivia) e o instantaneo guardado e reescrito: as etapas que rodavam viram `stopped` e o `logBytes` de cada
 * uma e o tamanho de log que a API recebeu, para a tela parar de reler. Na mesma volta, a retencao do conteudo de fora das
 * execucoes de agente encerradas (`removeOutsideContent`), um lote por vez.
 */
export class SweepReportedRunsUseCase {
  constructor(
    private readonly store: AgentsStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<{ interrupted: number; logsRemoved: number; expired: number }> {
    const now = this.clock().getTime();
    const interrupted = await this.interruptStale(new Date(now - DEPLOY_STALE_AFTER_MS));
    const logsRemoved = (await this.store.runLogs.purgeFinishedBefore(new Date(now - DEPLOY_LOG_RETENTION_MS))).length;
    const expired = await removeOutsideContent(this.store, new Date(now));
    return { interrupted, logsRemoved, expired };
  }

  private async interruptStale(silentSince: Date): Promise<number> {
    let interrupted = 0;
    for (const run of await this.store.runs.listIdle({ kind: DEPLOY_RUN_KIND, idleSince: silentSince })) {
      const snapshot = deployRunSnapshotSchema.safeParse(run.payload);
      const sizes = new Map(Object.entries(await this.store.runLogs.sizes(run.id)));
      // Um relato que chegou depois da lista move `updated_at`: `ifIdleSince` confere de novo dentro da transacao.
      const settled = await this.store.settleRun(run.id, {
        status: "failed",
        phase: "interrupted",
        error: DEPLOY_INTERRUPTED_CONCLUSION,
        ...(snapshot.success ? { payload: interruptedSnapshot(snapshot.data, run.updatedAt, sizes) } : {}),
        finishedAt: run.updatedAt,
        ifIdleSince: silentSince,
      });
      if (settled?.settled) interrupted++;
    }
    return interrupted;
  }
}
