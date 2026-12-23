import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import { ConflictError } from "../../common/http-errors";
import type { AgentRequests } from "../../api-core/requests/agent-requests";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { CancelTranscriptionUseCase } from "../request-transcription/cancel-transcription.usecase";

export const cancelRequestOperation = {
  method: "POST",
  path: "/api/requests/:requestId/cancel",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/:requestId/cancel`: para o que o agente ainda nao
 * terminou. O que ja foi gravado fica. O pedido de transcricao de video tambem
 * acerta o documento e a Leitura diaria (`CancelTranscriptionUseCase`). A tarefa agendada (um agente com agendamento, S26)
 * nao se cancela como um pedido: cancela-se a execucao dela.
 */
export function cancelRequestRoute(
  requests: Pick<AgentRequests, "view" | "cancel">,
  transcription: Pick<CancelTranscriptionUseCase, "execute">,
  scheduled?: Pick<ScheduledTaskStore, "get">,
): ApiRoute {
  return {
    ...cancelRequestOperation,
    handler: async ({ params, actor, runCancelled }) => {
      const requestId = params.requestId as string;
      if (await scheduled?.get(actor.userId, requestId)) {
        throw new ConflictError("A tarefa agendada não se cancela: cancele a execução em andamento.");
      }
      // `view` recusa o pedido de outra pessoa com o mesmo 404 de um id que nao existe.
      const { kind } = await requests.view(requestId, actor);
      if (kind === "save_content_with_transcription") await transcription.execute(requestId, actor);
      return requests.cancel(requestId, actor, runCancelled);
    },
  };
}
