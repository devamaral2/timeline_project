import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { selectionProblem } from "../../api-core/requests/model-catalog";
import { startRequestBody } from "../../api-core/requests/request-input.schemas";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import type { ApiRoute } from "../../http/api-route";
import { z } from "zod";
import { startRequestOperation } from "./start-request.route";

/**
 * `POST /api/requests` sobre o runtime dos agentes (S20 do plano da #352): a mesma operacao e as mesmas regras de entrada
 * da rota antiga (com `model`, o provedor precisa estar ligado e o modelo na lista dele), e o pedido vira um turno
 * `chat-turn` do `agents.db`. A resposta e o id da conversa, o mesmo em toda mensagem. Fica fora da tabela de rotas ate a S22b.
 */
export function startRequestAgentsRoute(chat: Pick<StartChatRequests, "start">): ApiRoute {
  return {
    ...startRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const problem = parsed.data.model && (await selectionProblem(parsed.data.model));
      if (problem) throw new InvalidInputError(problem);
      return { requestId: await chat.start(parsed.data, actor) };
    },
  };
}
