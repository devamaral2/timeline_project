import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { modelModeEnabled, selectionProblem } from "../../api-core/requests/model-catalog";
import { modelOwnerFor } from "../../api-core/requests/model-config";
import { startModelRequestBody } from "../../api-core/requests/request-input.schemas";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import { ForbiddenError, NotFoundError } from "../../common/http-errors";
import type { ApiRoute } from "../../http/api-route";
import { z } from "zod";
import { startModelRequestOperation } from "./start-model-request.route";

/**
 * `POST /api/requests/model` sobre o runtime dos agentes (S20 do plano da #352): a mesma operacao e as mesmas regras da
 * rota antiga (404 sem nenhum provedor, antes de ler o corpo; 400 para o provedor sem chave ou o modelo fora da lista),
 * e a mensagem vira um turno `chat-turn` de rota `model`. Quem nao e o dono que a escolha exige (o do MCP com as
 * ferramentas ligadas; sempre o da maquina no Claude Code, ADR 0037) recebe 403 antes de qualquer consulta ao provedor:
 * a do Claude Code abre o `claude`. Fica fora da tabela de rotas ate a S22b.
 */
export function startModelRequestAgentsRoute(chat: Pick<StartChatRequests, "startModel">): ApiRoute {
  return {
    ...startModelRequestOperation,
    handler: async ({ body, actor }) => {
      if (!modelModeEnabled()) throw new NotFoundError();
      const parsed = startModelRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const owner = modelOwnerFor(parsed.data.model);
      if (owner !== undefined && actor.userId !== owner) throw new ForbiddenError();
      const problem = await selectionProblem(parsed.data.model);
      if (problem) throw new InvalidInputError(problem);
      return chat.startModel(parsed.data, actor, owner);
    },
  };
}
