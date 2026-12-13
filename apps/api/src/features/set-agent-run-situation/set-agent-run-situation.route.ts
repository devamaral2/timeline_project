import type { AgentRunDto, SetTaskSituationInput } from "@repo/contracts";
import { runForClient } from "../../api-core/agent-runs/legacy-run-status";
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
    handler: async ({ params, query, body, actor }): Promise<AgentRunDto> => {
      assertSituationBody(body as Record<string, unknown>);
      const run = await setSituation.execute({ runId: params.runId as string, situation: (body as SetTaskSituationInput).situation }, actor);
      // O cliente publicado nao conhece Aguardando resposta; o novo avisa por `?acceptStatus=awaiting_user` (ADR 0046).
      return runForClient(run, query);
    },
  };
}
