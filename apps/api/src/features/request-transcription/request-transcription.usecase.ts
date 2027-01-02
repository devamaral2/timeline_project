import type { TranscriptionRequestInput, TranscriptionRequestResult } from "@repo/contracts";
import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import type { TranscriptionRuns } from "../../api-core/transcription/transcription-runs";
import { TaskValidationError } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";
import { TRANSCRIPTION_QUEUED_TEXT } from "../../api-core/transcription/transcription-worker.usecase";
import { readingName } from "../../api-core/tasks/daily-reading-article";
import { composeVideoArticle } from "../../api-core/transcription/video-article";

export { TRANSCRIPTION_QUEUED_TEXT };

/**
 * Pede a transcrição de um vídeo do YouTube (spec #39). Na ordem da D11 da #354: a execução `transcription` do `agents.db`
 * nasce primeiro (`placing`); depois o documento "Transcrição na fila" entra na Leitura diária do dia, que nasce a fazer às
 * 18h ou volta para a fazer (pela porta `DailyReadingGate`), com o id da execução em `created_by_run_id`; por fim a execução
 * passa a esperar o serviço local.
 *
 * O mesmo vídeo no mesmo dia, com o pedido ainda esperando ou formatando, devolve esse pedido; só o nome, as tags e os metadados que vieram
 * entram no documento. Se uma queda
 * deixou a execução sem o documento, o pedido repetido o grava (idempotente: a porta reconhece o documento pela fonte).
 * Com o pedido já terminado, nasce outro que atualiza o mesmo documento, como uma página guardada de novo.
 */
export class RequestTranscriptionUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "exclusive" | "today" | "describe">,
    private readonly runs: TranscriptionRuns,
  ) {}

  async execute(input: TranscriptionRequestInput, actor: AuthenticatedUser): Promise<TranscriptionRequestResult> {
    const video = youtubeVideoLinkOf(input.url);
    if (!video) throw new TaskValidationError("O endereço não é de um vídeo do YouTube");
    const queued = composeVideoArticle({ url: video.canonical, videoId: video.id }, TRANSCRIPTION_QUEUED_TEXT);
    if (!queued) throw new TaskValidationError("O endereço não é de um vídeo do YouTube");
    const name = input.title && readingName(input.title);
    const { tags, metadata } = input;
    const article = { ...queued, tags, metadata, ...(name ? { name, provisionalName: false } : {}) };
    const day = this.gate.today();

    // O olhar e a gravação ocupam a mesma vez da pessoa: dois cliques no mesmo vídeo dão um pedido só.
    return this.gate.exclusive(actor.userId, async (place) => {
      const opened = await this.runs.open(actor.userId, { url: video.canonical, videoId: video.id, day }, { admin: actor.admin === true });
      const { readingTaskId, artifactId } = opened.data;
      if (readingTaskId && artifactId) {
        // O pedido já existe, mas o que a pessoa escreveu agora sobre o vídeo não se perde.
        if (name || tags?.length || metadata) await this.gate.describe(actor, artifactId, { name, tags, metadata });
        return { requestId: opened.requestId, taskId: readingTaskId, artifactId, created: opened.created };
      }

      const placed = await place({ actor, article, day, createdByRunId: opened.requestId });
      await this.runs.placed(actor.userId, opened.requestId, { readingTaskId: placed.readingTaskId, artifactId: placed.artifactId });
      return { requestId: opened.requestId, taskId: placed.readingTaskId, artifactId: placed.artifactId, created: opened.created };
    });
  }
}
