import type { AgentRunDetailDto } from "@repo/contracts";
import { runForClient } from "../../api-core/agent-runs/legacy-run-status";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { GetAgentRunUseCase } from "./get-agent-run.usecase";

export const getAgentRunOperation = {
  method: "GET",
  path: "/api/agent-runs/:runId",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `GET /api/agent-runs/:runId`: a execucao, o projeto dela e as tarefas e os artefatos que ela criou. */
export function getAgentRunRoute(getAgentRun: GetAgentRunUseCase): ApiRoute {
  return {
    ...getAgentRunOperation,
    // O cliente publicado nao conhece Aguardando resposta; o novo avisa por `?acceptStatus=awaiting_user` (ADR 0046).
    handler: async ({ params, query, actor }): Promise<AgentRunDetailDto> =>
      runForClient(await getAgentRun.execute(params.runId as string, actor), query),
  };
}
