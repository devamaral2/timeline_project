import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { SITUATIONS } from "../../domain";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ConversationReviewResult, SetConversationReviewUseCase } from "./set-conversation-review.usecase";

export const setConversationReviewOperation = {
  method: "PUT",
  path: "/api/requests/:requestId/skip-review",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** A opcao nova: `false` manda a conversa para revisao, `true` volta a pular. */
export const setConversationReviewBody = z.strictObject({ skipReview: z.boolean() });

export const conversationReviewResultSchema = z.object({
  skipReview: z.boolean(),
  situation: z.enum(SITUATIONS).optional(),
  message: z.string(),
});

/**
 * `PUT /api/requests/:requestId/skip-review`: liga ou desliga "Pular revisao" da conversa. Desligar poe a situacao em
 * `to_review` na hora quando a conversa ja terminou o turno. Vale a ultima gravacao: repetir deixa tudo como esta.
 */
export function setConversationReviewRoute(setReview: Pick<SetConversationReviewUseCase, "execute">): ApiRoute {
  return {
    ...setConversationReviewOperation,
    handler: async ({ params, body, actor }): Promise<ConversationReviewResult> => {
      const parsed = setConversationReviewBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return setReview.execute({ conversationId: params.requestId as string, skipReview: parsed.data.skipReview }, actor);
    },
  };
}
