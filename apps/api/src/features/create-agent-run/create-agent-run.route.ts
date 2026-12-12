import { createAgentRunInputSchema } from "@repo/contracts/schemas";
import type { AgentRunDto } from "@repo/contracts";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { CreateAgentRunUseCase } from "./create-agent-run.usecase";

export const createAgentRunOperation = {
  method: "POST",
  path: "/api/agent-runs",
  status: 201,
  authentication: "gateway-session",
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `POST /api/agent-runs`: abre uma execucao de agente, ligada a um projeto do usuario quando o corpo traz `projectId`. */
export function createAgentRunRoute(createAgentRun: CreateAgentRunUseCase): ApiRoute {
  return {
    ...createAgentRunOperation,
    handler: ({ body, actor }): Promise<AgentRunDto> => {
      const parsed = createAgentRunInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return createAgentRun.execute(parsed.data, actor);
    },
  };
}
