import type { RequestDto } from "@repo/contracts";
import { isOpenAgentStatus, reviewFlagsOf, type ReviewChoice } from "@repo/domain";
import type { ConversationRuntimeClient } from "../../api-core/agent-runs/conversation-runtime-client";
import type { RequestTargets } from "../../api-core/requests/request-targets";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import {
  REVIEW_CHOICE_MESSAGES, type ConversationSkipReviewResult, type SetConversationSkipReviewUseCase,
} from "./set-conversation-skip-review.usecase";

/**
 * `PUT /api/requests/:id/skip-review` com a leitura dupla: a escolha da conversa do `agents.db` mora em
 * `agent_conversations.meta` (`skipReview`, `bookmarked`), e qualquer outro id segue para o caso de uso antigo.
 *
 * Como o antigo, com a conversa ja fora de um turno a situacao vira a escolha na hora (`meta.situation`); com um turno
 * aberto so a escolha muda, e a situacao se apaga (`null`) para o fim do turno derivar das flags. Uma situacao antiga na
 * `meta` nunca sobrevive a uma escolha nova.
 */
export class DualReadSetConversationSkipReview {
  constructor(
    private readonly legacy: Pick<SetConversationSkipReviewUseCase, "execute">,
    private readonly targets: Pick<RequestTargets, "resolve">,
    private readonly runtime: ConversationRuntimeClient,
    private readonly requests: { view(id: string, actor: AuthenticatedUser): Promise<RequestDto> },
  ) {}

  async execute(input: { conversationId: string; choice: ReviewChoice }, actor: AuthenticatedUser): Promise<ConversationSkipReviewResult> {
    const target = await this.targets.resolve(actor.userId, input.conversationId);
    if (!target) return this.legacy.execute(input, actor);
    if (target.kind !== "conversation") throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    const { id } = target.conversation;
    const settled = !isOpenAgentStatus((await this.requests.view(id, actor)).status);
    const flags = reviewFlagsOf(input.choice);
    if (!(await this.runtime.updateConversation(actor.userId, id, { meta: { ...flags, situation: settled ? input.choice : null } }))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { ...flags, choice: input.choice, ...(settled ? { situation: input.choice } : {}), message: REVIEW_CHOICE_MESSAGES[input.choice] };
  }
}
