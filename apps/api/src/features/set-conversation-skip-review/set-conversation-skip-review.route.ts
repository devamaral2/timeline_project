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

/**
 * A escolha nova: `skipReview` (a chave "Pular revisao" que ja existia: `false` manda a conversa para revisao, `true`
 * volta a pular) ou `choice` (as tres situacoes: Revisada, Guardada ou as duas desligadas). Um dos dois, nunca os dois.
 */
export const setConversationSkipReviewBody = z.union([
  z.strictObject({ skipReview: z.boolean() }),
  z.strictObject({ choice: z.enum(SITUATIONS) }),
]);

export const conversationSkipReviewResultSchema = z.object({
  skipReview: z.boolean(),
  bookmarked: z.boolean(),
  choice: z.enum(SITUATIONS),
  situation: z.enum(SITUATIONS).optional(),
  message: z.string(),
});

/**
 * `PUT /api/requests/:requestId/skip-review`: grava a escolha da conversa (Revisada, Guardada ou as duas desligadas). Com a
 * conversa fora de um turno, a situacao muda na hora. Vale a ultima gravacao: repetir deixa tudo como esta.
 */
export function setConversationSkipReviewRoute(setSkipReview: Pick<SetConversationSkipReviewUseCase, "execute">): ApiRoute {
  return {
    ...setConversationSkipReviewOperation,
    handler: async ({ params, body, actor }): Promise<ConversationSkipReviewResult> => {
      const parsed = setConversationSkipReviewBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const choice = "choice" in parsed.data ? parsed.data.choice : parsed.data.skipReview ? "reviewed" : "to_review";
      return setSkipReview.execute({ conversationId: params.requestId as string, choice }, actor);
    },
  };
}
