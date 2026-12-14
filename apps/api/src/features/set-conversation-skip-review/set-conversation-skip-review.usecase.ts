import { isOpenRequestStatus, type RequestDto } from "@repo/contracts";
import { reviewFlagsOf, type ReviewChoice, type Situation } from "@repo/domain";
import type { RequestTargets } from "../../api-core/requests/request-targets";
import { type ThreadsService, threadSituationOf } from "../../api-core/threads/threads.service";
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
 * `PUT /api/requests/:id/skip-review`, compatibilidade (ADR 0045): a escolha de revisao da conversa de chat (ou do pedido
 * avulso), uma de tres, passa a ser a situacao da THREAD dela: Revisada e Finalizadas (a thread nao tem mais "sem situacao"),
 * Guardada e Reservadas, as duas desligadas (`to_review`) e Aguardando revisao. Ligar uma desliga a outra. Vale na hora, com a
 * conversa dentro de um turno ou fora dele; uma mensagem nova da conversa em Reservadas ou Finalizadas a devolve a Aguardando
 * revisao. A thread de uma tarefa agendada em pe recusa (409).
 */
export class SetConversationSkipReviewUseCase {
  constructor(
    private readonly targets: Pick<RequestTargets, "resolve">,
    private readonly threads: Pick<ThreadsService, "writeSituation">,
    private readonly requests: { view(id: string, actor: AuthenticatedUser): Promise<RequestDto> },
  ) {}

  async execute(input: { conversationId: string; choice: ReviewChoice }, actor: AuthenticatedUser): Promise<ConversationSkipReviewResult> {
    const target = await this.targets.resolve(actor.userId, input.conversationId);
    if (!target) throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    const viewId = target.kind === "conversation" ? target.conversation.id : target.run.id;
    const threadId = target.kind === "conversation" ? target.conversation.id : target.run.threadId;
    const settled = !isOpenRequestStatus((await this.requests.view(viewId, actor)).status);
    const flags = reviewFlagsOf(input.choice);
    await this.threads.writeSituation(actor.userId, threadId, threadSituationOf(input.choice));
    return { ...flags, choice: input.choice, ...(settled ? { situation: input.choice } : {}), message: REVIEW_CHOICE_MESSAGES[input.choice] };
  }
}
