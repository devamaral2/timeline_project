import { NotFoundError } from "../../common/http-errors";
import type { ReviewChoice, Situation } from "@repo/domain";
import type { RequestStore } from "../../api-core/requests/request-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O que a ferramenta devolve ao agente: a escolha que ficou, a situacao (quando a conversa ja terminou) e a frase pronta. */
export interface ConversationSkipReviewResult {
  skipReview: boolean;
  bookmarked: boolean;
  choice: ReviewChoice;
  situation?: Situation;
  message: string;
}

export const REVIEW_CHOICE_MESSAGES: Record<ReviewChoice, string> = {
  reviewed: "A conversa está revisada: cada turno concluído termina revisado.",
  bookmarked: "A conversa está guardada: cada turno termina guardado.",
  to_review: "A conversa está para revisão: Revisada e Guardada ficaram desligadas.",
};

/**
 * A escolha da conversa de chat para os proximos turnos (ADR 0026), uma de tres: Revisada (a chave "Pular revisao" que
 * ja existia, o padrao: o turno que termina bem fecha `reviewed`), Guardada (todo turno fecha `bookmarked`) ou as duas
 * desligadas (`to_review`). Ligar uma desliga a outra. Com a conversa ja fora de um turno, a situacao muda na hora;
 * com um turno em andamento, so a escolha muda e o fim do turno grava a situacao.
 */
export class SetConversationSkipReviewUseCase {
  constructor(private readonly requests: Pick<RequestStore, "setReviewChoice">) {}

  async execute(input: { conversationId: string; choice: ReviewChoice }, actor: AuthenticatedUser): Promise<ConversationSkipReviewResult> {
    const result = await this.requests.setReviewChoice(input.conversationId, actor.userId, input.choice);
    if (!result) throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    return { ...result, choice: input.choice, message: REVIEW_CHOICE_MESSAGES[input.choice] };
  }
}
