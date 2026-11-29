import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { SITUATIONS } from "../../domain";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ConversationSkipReviewResult, SetConversationSkipReviewUseCase } from "./set-conversation-skip-review.usecase";

export const setConversationSkipReviewOperation = {
  method: "PUT",
  path: "/api/requests/:requestId/skip-review",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** A opcao nova: `false` manda a conversa para revisao, `true` volta a pular. */
export const setConversationSkipReviewBody = z.strictObject({ skipReview: z.boolean() });

export const conversationSkipReviewResultSchema = z.object({
  skipReview: z.boolean(),
  situation: z.enum(SITUATIONS).optional(),
  message: z.string(),
});

/**
 * `PUT /api/requests/:requestId/skip-review`: liga ou desliga "Pular revisao" da conversa. Desligar poe a situacao em
 * `to_review` na hora quando a conversa ja terminou o turno. Vale a ultima gravacao: repetir deixa tudo como esta.
 */
export function setConversationSkipReviewRoute(setSkipReview: Pick<SetConversationSkipReviewUseCase, "execute">): ApiRoute {
  return {
    ...setConversationSkipReviewOperation,
    handler: async ({ params, body, actor }): Promise<ConversationSkipReviewResult> => {
      const parsed = setConversationSkipReviewBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return setSkipReview.execute({ conversationId: params.requestId as string, skipReview: parsed.data.skipReview }, actor);
    },
  };
}
