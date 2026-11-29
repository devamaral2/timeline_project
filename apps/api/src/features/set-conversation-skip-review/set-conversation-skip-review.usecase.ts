import { NotFoundError } from "../../common/http-errors";
import type { Situation } from "../../domain";
import type { RequestStore } from "../../api-core/requests/request-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O que a ferramenta devolve ao agente: a opcao que ficou, a situacao (quando a conversa ja terminou) e a frase pronta. */
export interface ConversationSkipReviewResult {
  skipReview: boolean;
  situation?: Situation;
  message: string;
}

/**
 * "Pular revisao" da conversa de chat (ADR 0026): nasce ligada, e o turno que termina bem deixa a situacao `reviewed` (um que falha ou e interrompido deixa `to_review`).
 * Desligar (pelo detalhe, ou a pessoa pedindo no chat "manda esta conversa para revisao") poe a situacao em `to_review`
 * na hora, se a conversa ja terminou o turno.
 */
export class SetConversationSkipReviewUseCase {
  constructor(private readonly requests: Pick<RequestStore, "setSkipReview">) {}

  async execute(input: { conversationId: string; skipReview: boolean }, actor: AuthenticatedUser): Promise<ConversationSkipReviewResult> {
    const result = await this.requests.setSkipReview(input.conversationId, actor.userId, input.skipReview);
    if (!result) throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    return {
      ...result,
      message: result.skipReview
        ? "A revisão desta conversa passa a ser pulada: cada turno concluído termina revisado."
        : "A conversa está para revisão: a opção Pular revisão ficou desligada.",
    };
  }
}
