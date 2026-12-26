import type { CancelAgentRunResultDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { CancelAgentRunUseCase } from "./cancel-agent-run.usecase";

export const cancelAgentRunOperation = {
  method: "POST",
  path: "/api/agent-runs/:runId/cancel",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `POST /api/agent-runs/:runId/cancel`: pede o cancelamento da execucao e diz a espera de pior caso. */
export function cancelAgentRunRoute(cancelAgentRun: CancelAgentRunUseCase): ApiRoute {
  return {
    ...cancelAgentRunOperation,
    handler: async ({ params, actor, runCancelled }): Promise<CancelAgentRunResultDto> => {
      const runId = params.runId as string;
      const result = await cancelAgentRun.execute(runId, actor);
      if (result.outcome !== "finished") runCancelled(runId);
      return result;
    },
  };
}
