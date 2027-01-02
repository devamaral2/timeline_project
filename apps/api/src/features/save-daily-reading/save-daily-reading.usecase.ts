import type { PlacedArticle } from "../../api-core/tasks/daily-reading.gate";
import type { DailyReadingInput, DailyReadingResult } from "@repo/contracts";
import { TaskValidationError } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { SAVE_FAILED_MESSAGE, type SavedContentRuns } from "../../api-core/saved-content/saved-content-runs";
import { composeReadingArticle } from "../../api-core/tasks/daily-reading-article";
import type { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";
import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import type { RequestTranscriptionUseCase } from "../request-transcription/request-transcription.usecase";

/**
 * Guarda uma página lida na tarefa "Leitura diária" do dia, pela porta da
 * leitura (`DailyReadingGate`): a regra de achar ou criar a leitura, ligar o
 * artefato e devolvê-la para a fazer mora lá. Guardar de novo a mesma página no
 * mesmo dia atualiza o artefato dela, não cria outro.
 *
 * Cada gravação é uma execução `save-content` do `agents.db` (#354, ordem da D11): ela nasce antes, o artefato e a leitura
 * que nascem levam o id dela em `created_by_run_id`, e ela fecha `succeeded` depois, com onde o conteúdo caiu. Não há mais
 * linha de execução de agente `save_content` em `app.db`.
 */
export class SaveDailyReadingUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "place">,
    private readonly runs: SavedContentRuns,
    /** A página de um vídeo do YouTube vira o pedido de transcrição, como a extensão já faz. */
    private readonly transcribe?: Pick<RequestTranscriptionUseCase, "execute">,
  ) {}

  async execute(input: DailyReadingInput, actor: AuthenticatedUser): Promise<DailyReadingResult> {
    if (this.transcribe && youtubeVideoLinkOf(input.url)) {
      // Guardar o texto da página de um vídeo daria uma nota sem player nem transcrição: o documento é o do pedido.
      const requested = await this.transcribe.execute({ url: input.url, tags: input.tags, metadata: input.metadata }, actor);
      return { taskId: requested.taskId, artifactId: requested.artifactId, taskCreated: false, artifactCreated: requested.created };
    }
    const article = composeReadingArticle(input);
    if (!article) throw new TaskValidationError("Invalid url");

    const { runId } = await this.runs.begin(actor.userId, { source: "daily-reading", title: article.name, url: article.sourceUrl });
    let placed: PlacedArticle;
    try {
      placed = await this.gate.place({ actor, article, createdByRunId: runId });
    } catch (error) {
      await this.runs.fail(actor.userId, runId, SAVE_FAILED_MESSAGE).catch(() => undefined);
      throw error;
    }
    await this.runs.finish(actor.userId, runId, { readingTaskId: placed.readingTaskId, artifactId: placed.artifactId });
    return {
      taskId: placed.readingTaskId,
      artifactId: placed.artifactId,
      taskCreated: placed.readingCreated,
      artifactCreated: placed.artifactCreated,
    };
  }
}
