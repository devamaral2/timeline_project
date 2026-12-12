import type { AgentFilesService } from "@repo/agent-files";
import type { RequestDto } from "@repo/contracts";
import { assertConfigOwner, configAsNotFound, parseConfigInput } from "../../api-core/agent/config/agent-config-access";
import type { StartStandaloneRequests } from "../../api-core/requests/start-standalone-requests";
import type { ApiRoute } from "../../http/api-route";
import { editRequestBody, requestAgentFileEditOperation } from "./request-agent-file-edit.route";

/**
 * `POST /api/ai/config/edit-request` sobre o runtime dos agentes (S21 do plano da #352, Q-A): a mesma operacao, o mesmo corpo
 * e a mesma resposta (o pedido inteiro) da rota antiga, e o pedido vira uma execucao `agent-file-edit` do `agents.db`, que o
 * worker faz com a capability de arquivos confinada a `AGENT_FILES_DIR`. So o dono acessa (ADR 0004/0005): 403 antes de qualquer
 * leitura. Sem o Hermes nao ha o 404 da `AI_AUTOMATION` desligada: o pedido existe sempre que o worker roda. O arquivo que nao
 * existe e 404 e o caminho recusado e 400. Fica fora da tabela de rotas ate a S22b.
 */
export function requestAgentFileEditAgentsRoute(
  files: Pick<AgentFilesService, "read">,
  requests: Pick<StartStandaloneRequests, "startAgentFileEdit">,
): ApiRoute {
  return {
    ...requestAgentFileEditOperation,
    handler: async ({ body, actor }): Promise<RequestDto> => {
      assertConfigOwner(actor);
      const input = parseConfigInput(editRequestBody, body);
      await configAsNotFound(() => files.read(input.path));
      return requests.startAgentFileEdit(input, actor);
    },
  };
}
