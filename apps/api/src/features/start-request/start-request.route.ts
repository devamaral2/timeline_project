import type { FreeOfferReader } from "../../api-core/requests/free-offer";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { chatSelectionProblem, type PublishedProviders } from "../../api-core/requests/model-catalog";
import { startRequestBody } from "../../api-core/requests/request-input.schemas";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const startRequestOperation = {
  method: "POST",
  path: "/api/requests",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests`: a mensagem do chat. Com `model`, o modelo precisa estar no catalogo do provedor; o pedido
 * vira um turno `chat-turn` do `agents.db` (a unica criacao desde a S22b da #352), que o worker roda. A resposta e o id da
 * conversa, o mesmo em toda mensagem.
 */
export function startRequestRoute(chat: Pick<StartChatRequests, "start">, catalog: (userId: string) => Promise<PublishedProviders | undefined>, freeOffer: FreeOfferReader): ApiRoute {
  return {
    ...startRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      if (!parsed.data.allowSensitive) refuseSensitiveData(parsed.data.text);
      const problem = parsed.data.model && (await chatSelectionProblem(parsed.data.model, await catalog(actor.userId), undefined, undefined, { admin: actor.admin === true, free: await freeOffer() }));
      if (problem) throw new HttpError(problem.status ?? 400, problem.message, problem.code ? { code: problem.code } : undefined);
      return { requestId: await chat.start(parsed.data, actor) };
    },
  };
}
