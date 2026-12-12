import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { startVoiceRequestBody } from "../../api-core/requests/request-input.schemas";
import type { StartStandaloneRequests } from "../../api-core/requests/start-standalone-requests";
import type { ApiRoute } from "../../http/api-route";
import { z } from "zod";
import { startVoiceRequestOperation } from "./start-voice-request.route";

/**
 * `POST /api/requests/voice` sobre o runtime dos agentes (S21 do plano da #352): a mesma operacao e o mesmo corpo da rota
 * antiga, e a fala vira uma execucao `voice` do `agents.db`. A tarefa criada aparece em `entities` de
 * `GET /api/requests/:requestId`. Reenviar o `clientMessageId` devolve o pedido ja aceito. Fica fora da tabela de rotas ate a S22b.
 */
export function startVoiceRequestAgentsRoute(requests: Pick<StartStandaloneRequests, "startVoice">): ApiRoute {
  return {
    ...startVoiceRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startVoiceRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return { requestId: await requests.startVoice(parsed.data, actor) };
    },
  };
}
