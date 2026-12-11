import type { DailyReadingResult, WhatsAppSummaryInput } from "@repo/contracts";
import { Task, type ArtifactModel } from "@repo/domain";
import type { TaskRelations } from "../../api-core/tasks/task-relations";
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
 * Quem chama é o Hermes, pelo MCP, por iniciativa dele: ele lê as conversas no WhatsApp, escreve o texto em fichas
 * (`docs/summary-cards.md`) e chama `save_whatsapp_summary`. A gravação fica registrada como a tarefa de agente
 * `save_content`, como a página lida pela extensão.
 */
export class SaveWhatsAppSummaryUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "place" | "now">,
    private readonly relations: TaskRelations,
  ) {}

  async execute(input: WhatsAppSummaryInput, actor: AuthenticatedUser, writer?: ArtifactModel): Promise<DailyReadingResult> {
    const name = input.title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) || "Conversas de hoje";
    const markdown = input.markdown.trim();

    const placed = await this.gate.place({
      actor,
      article: { type: "whatsapp_summary", name, body: `${markdown}\n`, sourceUrl: WHATSAPP_SOURCE_URL },
      writer,
      companion: (where) => {
        const now = this.gate.now();
        const saved = Task.create({
          userId: actor.userId,
          actor: "agent",
          kind: "save_content",
          status: "completed",
          name: `Resumo do WhatsApp: ${name}`,
          startedAt: now,
          finishedAt: now,
          data: { source: "whatsapp" },
          artifactLinks: [{ artifactId: where.artifactId, relation: where.artifactRelation(), fromRecurrence: false }],
        });
        return {
          tasks: [{ op: "create", entity: saved }],
          afterWrite: (tx) =>
            this.relations.record(tx, {
              fromTaskId: saved.id,
              toTaskId: where.readingTaskId,
              relation: where.readingRelation(),
            }),
        };
      },
    });

    return {
      taskId: placed.readingTaskId,
      artifactId: placed.artifactId,
      taskCreated: placed.readingCreated,
      artifactCreated: placed.artifactCreated,
    };
  }
}
