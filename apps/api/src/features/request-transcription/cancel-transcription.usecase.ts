import type { TranscriptionRuns } from "../../api-core/transcription/transcription-runs";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";
import { composeRequestArticle } from "../../api-core/transcription/video-article";

/** O que o documento diz depois que a pessoa cancela o pedido. */
export const TRANSCRIPTION_CANCELLED_TEXT = "Transcrição cancelada";

/**
 * A pessoa cancela o pedido de transcrição (spec #39), esperando o serviço local ou a formatação: o documento passa a dizer
 * "Transcrição cancelada" e a Leitura diária do dia do pedido volta para a fazer; depois a execução `transcription` sai da
 * fila (o que o serviço local entregar depois, com o lease que tinha, não vale mais) e, se o resultado já tinha sido
 * entregue, a execução de formatação é cancelada também. Uma queda entre o documento e o cancelamento deixa o pedido ativo:
 * cancelar de novo conclui.
 */
export class CancelTranscriptionUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "place">,
    private readonly runs: TranscriptionRuns,
  ) {}

  /** `false` quando não há o que cancelar: o pedido já terminou ou não é desta pessoa. */
  async execute(requestId: string, actor: AuthenticatedUser): Promise<boolean> {
    const data = await this.runs.openOf(actor.userId, requestId);
    if (!data) return false;

    await this.gate.place({
      // Quem escreve o aviso e o app, com o titulo do video: o cancelamento nao devolve o documento a `person` (ADR 0082).
      actor: { ...actor, origin: "model" },
      article: composeRequestArticle(data, TRANSCRIPTION_CANCELLED_TEXT),
      day: data.day,
      ...(data.artifactId ? { artifactId: data.artifactId } : {}),
      createdByRunId: requestId,
    });
    return this.runs.cancel(actor.userId, requestId);
  }
}
