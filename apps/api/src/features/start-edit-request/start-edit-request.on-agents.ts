import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { selectionProblem } from "../../api-core/requests/model-catalog";
import { startEditRequestBody } from "../../api-core/requests/request-input.schemas";
import type { StartStandaloneRequests } from "../../api-core/requests/start-standalone-requests";
import type { ApiRoute } from "../../http/api-route";
import { z } from "zod";
import { startEditRequestOperation } from "./start-edit-request.route";

/**
 * `POST /api/requests/edit` sobre o runtime dos agentes (S21 do plano da #352): a mesma operacao e as mesmas regras de
 * entrada da rota antiga (com `model`, o provedor precisa estar ligado e o modelo na lista dele), e o pedido vira uma execucao
 * `entity-edit` do `agents.db` (a `agent-file-edit` para a skill e o agente do dono). A resposta e o id da execucao. Fica fora
 * da tabela de rotas ate a S22b.
 */
export function startEditRequestAgentsRoute(requests: Pick<StartStandaloneRequests, "startEdit">): ApiRoute {
  return {
    ...startEditRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startEditRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const problem = parsed.data.model && (await selectionProblem(parsed.data.model));
      if (problem) throw new InvalidInputError(problem);
      return { requestId: await requests.startEdit(parsed.data, actor) };
    },
  };
}
