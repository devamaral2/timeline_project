import type { AgentRunDto, SetTaskSituationInput } from "@repo/contracts";
import { assertSituationBody } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { SetAgentRunSituationUseCase } from "./set-agent-run-situation.usecase";

export const setAgentRunSituationOperation = {
  method: "PUT",
  path: "/api/agent-runs/:runId/situation",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `PUT /api/agent-runs/:runId/situation`: guarda a revisao da execucao que terminou; o corpo e o da tarefa. */
export function setAgentRunSituationRoute(setSituation: SetAgentRunSituationUseCase): ApiRoute {
  return {
    ...setAgentRunSituationOperation,
    handler: ({ params, body, actor }): Promise<AgentRunDto> => {
      assertSituationBody(body as Record<string, unknown>);
      return setSituation.execute({ runId: params.runId as string, situation: (body as SetTaskSituationInput).situation }, actor);
    },
  };
}
