import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { modelModeEnabled, selectionProblem } from "../../api-core/requests/model-catalog";
import { modelOwnerFor } from "../../api-core/requests/model-owner";
import { startModelRequestBody } from "../../api-core/requests/request-input.schemas";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import { ForbiddenError, NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const startModelRequestOperation = {
  method: "POST",
  path: "/api/requests/model",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/model`: o modo modelo do chat (ADR 0019). So existe com ao menos uma chave de provedor: sem nenhuma, o
 * 404 vem antes de ler o corpo, e e assim que o cliente descobre que o modo nao existe aqui (400 para o provedor sem chave ou
 * o modelo fora da lista). A mensagem vira um turno `chat-turn` de rota `model` no `agents.db`. Quem nao e o dono que a
 * escolha exige (o do MCP com as ferramentas ligadas; sempre o da maquina no Claude Code, ADR 0037) recebe 403 antes de
 * qualquer consulta ao provedor: a do Claude Code abre o `claude`.
 */
export function startModelRequestRoute(chat: Pick<StartChatRequests, "startModel">): ApiRoute {
  return {
    ...startModelRequestOperation,
    handler: async ({ body, actor }) => {
      if (!modelModeEnabled()) throw new NotFoundError();
      const parsed = startModelRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      refuseSensitiveData(parsed.data.text);
      const owner = modelOwnerFor(parsed.data.model);
      if (owner !== undefined && actor.userId !== owner) throw new ForbiddenError();
      const problem = await selectionProblem(parsed.data.model);
      if (problem) throw new InvalidInputError(problem);
      return chat.startModel(parsed.data, actor, owner);
    },
  };
}
