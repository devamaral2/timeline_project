import type { AgentRunDto } from "@repo/contracts";
import { parseListSize } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ListAgentRunsUseCase } from "./list-agent-runs.usecase";

export const listAgentRunsOperation = {
  method: "GET",
  path: "/api/agent-runs",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

const DEFAULT_LIMIT = 50;

/** `GET /api/agent-runs`: as execucoes do usuario, com `projectId` para filtrar por projeto. */
export function listAgentRunsRoute(listAgentRuns: ListAgentRunsUseCase): ApiRoute {
  return {
    ...listAgentRunsOperation,
    handler: ({ query, actor }): Promise<AgentRunDto[]> =>
      listAgentRuns.execute(
        {
          projectId: typeof query.projectId === "string" && query.projectId !== "" ? query.projectId : undefined,
          limit: parseListSize("limit", query.limit as string | undefined, DEFAULT_LIMIT),
        },
        actor,
      ),
  };
}
