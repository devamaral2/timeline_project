import type { AgentRunUpdatesPageDto } from "@repo/contracts";
import { BadRequestError } from "../../common/http-errors";
import type { AgentRunUpdatesUseCase } from "../../api-core/agent-runs/agent-run-updates.usecase";
import { parseCursor } from "../../api-core/agent-runs/update-cursor";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const listAgentRunUpdatesOperation = {
  method: "GET",
  path: "/api/agent-runs/:runId/updates",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `GET /api/agent-runs/:runId/updates`: uma pagina das atualizacoes depois do cursor `after`, para quem nao usa o stream. */
export function listAgentRunUpdatesRoute(updates: AgentRunUpdatesUseCase): ApiRoute {
  return {
    ...listAgentRunUpdatesOperation,
    handler: ({ params, query, actor }): Promise<AgentRunUpdatesPageDto> => {
      const rawLimit = query.limit;
      const limit = rawLimit === undefined ? undefined : Number(rawLimit);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new BadRequestError("Invalid limit");
      return updates.page(params.runId as string, parseCursor(query.after), limit, actor);
    },
  };
}
