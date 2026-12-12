import { type AgentsStore, TRANSCRIPTION_RUN_KIND } from "@repo/agents/store";
import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import type { TranscriptionDocumentWriter } from "../../format-transcription/document-writer";
import { composeVideoArticle } from "../../format-transcription/video-article";

/** O que a execucao `transcription` guarda em `meta` (ver `openTranscriptionRun` e `markTranscriptionPlaced`). */
interface TranscriptionRequestMeta {
  day?: string;
  artifactId?: string;
  noticePlaced?: boolean;
}

/** O que o documento diz quando as reservas do servico local se esgotaram sem entrega (o mesmo da API para a falha `failed`). */
export const LEASE_EXPIRED_NOTICE = "Transcrição indisponível: a transcrição falhou.";

/**
 * Uma varredura: o lease que o servico local deixou vencer volta o job para a fila e, esgotadas as reservas, a execucao
 * `transcription` falha. Quem recuperava era so a reserva do proprio usuario na API; com o servico desligado ninguem
 * reservava e o pedido ficava em `running` para sempre. Aqui o worker recupera por tipo, de qualquer usuario, e grava o
 * aviso no documento (o motivo e a leitura volta para a fazer), como a API faz na reserva. Uma queda entre a falha e o
 * aviso e reparada pela proxima reserva da API (`unnoticed`), que le o mesmo marcador `noticePlaced`.
 */
export class SweepExpiredTranscriptionLeasesUseCase {
  constructor(
    private readonly store: AgentsStore,
    private readonly writer: TranscriptionDocumentWriter,
  ) {}

  async execute(): Promise<{ failed: number }> {
    let failed = 0;
    for (const job of await this.store.jobs.recover({ kinds: [TRANSCRIPTION_RUN_KIND] })) {
      if (job.status !== "failed") continue;
      const run = await this.store.runs.get(job.runId, job.userId);
      if (!run || run.status !== "failed") continue;
      const meta = run.meta as TranscriptionRequestMeta;
      if (meta.noticePlaced === true) continue;
      await this.notice(run.id, run.userId, run.payload, meta);
      failed++;
    }
    return { failed };
  }

  private async notice(runId: string, userId: string, payload: unknown, meta: TranscriptionRequestMeta): Promise<void> {
    const url = String((payload as { url?: unknown } | null)?.url ?? "");
    const link = youtubeVideoLinkOf(url);
    if (!link || !meta.day || !meta.artifactId) return;
    const placed = await this.writer.place({
      userId,
      runId,
      day: meta.day,
      artifactId: meta.artifactId,
      article: composeVideoArticle({ url: link.canonical, videoId: link.id }, LEASE_EXPIRED_NOTICE),
    });
    await this.store.runs.setMeta(runId, { noticePlaced: true, readingTaskId: placed.readingTaskId, artifactId: placed.artifactId }, { userId, allowFinished: true });
  }
}
