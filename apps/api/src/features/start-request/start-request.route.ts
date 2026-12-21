import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { selectionProblem } from "../../api-core/requests/model-catalog";
import { startRequestBody } from "../../api-core/requests/request-input.schemas";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const startRequestOperation = {
  method: "POST",
  path: "/api/requests",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests`: a mensagem do chat. Com `model`, o provedor precisa estar ligado e o modelo na lista dele; o pedido
 * vira um turno `chat-turn` do `agents.db` (a unica criacao desde a S22b da #352), que o worker roda. A resposta e o id da
 * conversa, o mesmo em toda mensagem.
 */
export function startRequestRoute(chat: Pick<StartChatRequests, "start">): ApiRoute {
  return {
    ...startRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      refuseSensitiveData(parsed.data.text);
      const problem = parsed.data.model && (await selectionProblem(parsed.data.model));
      if (problem) throw new InvalidInputError(problem);
      return { requestId: await chat.start(parsed.data, actor) };
    },
  };
}
