import type { AgentFilesService } from "@repo/agent-files";
import type { RequestDto } from "@repo/contracts";
import { assertConfigOwner, configAsNotFound, configPath, parseConfigInput } from "../../api-core/agent/config/agent-config-access";
import type { StartStandaloneRequests } from "../../api-core/requests/start-standalone-requests";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { clientMessageIdSchema } from "../../api-core/agent/agent-input.schemas";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const editRequestBody = z.object({
  path: configPath,
  request: z.string().trim().min(1).max(4000),
  /** Estavel por pedido: reenviar devolve o pedido ja aceito, sem uma segunda execucao. */
  clientMessageId: clientMessageIdSchema,
});

export const requestAgentFileEditOperation = {
  method: "POST",
  path: "/api/ai/config/edit-request",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/ai/config/edit-request`: o dono pede uma alteracao num arquivo de skill ou agente (ADR 0005, Q-A da #352). O
 * pedido vira uma execucao `agent-file-edit` do `agents.db`, que o worker faz com a capability de arquivos confinada a
 * `AGENT_FILES_DIR`, e a resposta e o pedido inteiro (`RequestDto`). So o dono acessa (ADR 0004/0005): 403 antes de qualquer
 * leitura. O arquivo que nao existe e 404 e o caminho recusado e 400. Sem a pasta montada no worker a execucao falha, nao a rota.
 */
export function requestAgentFileEditRoute(
  files: Pick<AgentFilesService, "read">,
  requests: Pick<StartStandaloneRequests, "startAgentFileEdit">,
): ApiRoute {
  return {
    ...requestAgentFileEditOperation,
    handler: async ({ body, actor }): Promise<RequestDto> => {
      assertConfigOwner(actor);
      const input = parseConfigInput(editRequestBody, body);
      refuseSensitiveData(input.request);
      await configAsNotFound(() => files.read(input.path));
      return requests.startAgentFileEdit(input, actor);
    },
  };
}
