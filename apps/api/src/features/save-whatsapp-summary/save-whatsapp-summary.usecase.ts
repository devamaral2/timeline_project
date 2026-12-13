import type { PlacedArticle } from "../../api-core/tasks/daily-reading.gate";
import type { DailyReadingResult, WhatsAppSummaryInput } from "@repo/contracts";
import type { ArtifactModel } from "@repo/domain";
import { SAVE_FAILED_MESSAGE, type SavedContentRuns } from "../../api-core/saved-content/saved-content-runs";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";

/**
 * O endereço de reconhecimento do resumo. Ele não entra no texto (o resumo não é uma página lida), mas a porta da
 * leitura pede um: é por ele que uma página seria reconhecida. O resumo é reconhecido pelo próprio tipo.
 */
const WHATSAPP_SOURCE_URL = "https://wa.me/";

const NAME_MAX = 200;

/**
 * Guarda o resumo das conversas do WhatsApp no dia, pela porta da leitura (`DailyReadingGate`): a leitura do dia é
 * encontrada ou criada (a fazer, às 18h), o resumo entra nela como artefato `whatsapp_summary` e a leitura volta para
 * a fazer. Salvar de novo no mesmo dia atualiza o mesmo resumo, em vez de criar outro.
 *
 * Quem chama é o agente, pelo MCP, por iniciativa dele: ele lê as conversas no WhatsApp, escreve o texto em fichas
 * (`docs/summary-cards.md`) e chama `save_whatsapp_summary`. A gravação é a execução `save-content` do `agents.db`
 * (#354, ordem da D11): nasce antes, o que nasce leva o id dela em `created_by_run_id` e ela fecha depois.
 */
export class SaveWhatsAppSummaryUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "place">,
    private readonly runs: SavedContentRuns,
  ) {}

  async execute(input: WhatsAppSummaryInput, actor: AuthenticatedUser, writer?: ArtifactModel): Promise<DailyReadingResult> {
    const name = input.title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) || "Conversas de hoje";
    const markdown = input.markdown.trim();

    const { runId } = await this.runs.begin(actor.userId, { source: "whatsapp-summary", title: name });
    let placed: PlacedArticle;
    try {
      placed = await this.gate.place({
        actor,
        article: { type: "whatsapp_summary", name, body: `${markdown}\n`, sourceUrl: WHATSAPP_SOURCE_URL },
        writer,
        createdByRunId: runId,
      });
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
