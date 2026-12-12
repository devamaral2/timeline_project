import { isOpenRequestStatus, type RequestDto } from "@repo/contracts";
import { reviewFlagsOf, type ReviewChoice, type Situation } from "@repo/domain";
import type { ConversationRuntimeClient } from "../../api-core/agent-runs/conversation-runtime-client";
import type { RequestTargets } from "../../api-core/requests/request-targets";
import { NotFoundError } from "../../common/http-errors";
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
 * `PUT /api/requests/:id/skip-review`: a escolha da conversa de chat para os proximos turnos (ADR 0026), uma de tres:
 * Revisada (o padrao: o turno que termina bem fecha `reviewed`), Guardada (todo turno fecha `bookmarked`) ou as duas
 * desligadas (`to_review`). Ligar uma desliga a outra. Mora em `agent_conversations.meta` (`skipReview`, `bookmarked`).
 *
 * Com a conversa ja fora de um turno a situacao vira a escolha na hora (`meta.situation`); com um turno aberto so a
 * escolha muda, e a situacao se apaga (`null`) para o fim do turno derivar das flags. Uma situacao antiga na `meta` nunca
 * sobrevive a uma escolha nova.
 */
export class SetConversationSkipReviewUseCase {
  constructor(
    private readonly targets: Pick<RequestTargets, "resolve">,
    private readonly runtime: Pick<ConversationRuntimeClient, "updateConversation">,
    private readonly requests: { view(id: string, actor: AuthenticatedUser): Promise<RequestDto> },
  ) {}

  async execute(input: { conversationId: string; choice: ReviewChoice }, actor: AuthenticatedUser): Promise<ConversationSkipReviewResult> {
    const target = await this.targets.resolve(actor.userId, input.conversationId);
    if (target?.kind !== "conversation") throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    const { id } = target.conversation;
    const settled = !isOpenRequestStatus((await this.requests.view(id, actor)).status);
    const flags = reviewFlagsOf(input.choice);
    if (!(await this.runtime.updateConversation(actor.userId, id, { meta: { ...flags, situation: settled ? input.choice : null } }))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { ...flags, choice: input.choice, ...(settled ? { situation: input.choice } : {}), message: REVIEW_CHOICE_MESSAGES[input.choice] };
  }
}
