import type { DeployStepLogRead } from "@repo/contracts";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ReadDeployLogUseCase } from "./read-deploy-log.usecase";

export const readDeployLogOperation = {
  method: "GET",
  path: "/api/agent-runs/:runId/deploy/steps/:stepId/log",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** Compat por um slice (S23): o caminho antigo, onde `taskId` e o id da execucao. Sai em S28/S33. */
export const readTaskDeployLogOperation = {
  method: "GET",
  path: "/api/tasks/:taskId/deploy/steps/:stepId/log",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

function parseOffset(value: string | string[] | undefined): number {
  if (value === undefined) return 0;
  if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) throw new InvalidInputError("offset must be a non-negative integer");
  return Number(value);
}

/**
 * `GET /api/agent-runs/:runId/deploy/steps/:stepId/log?offset=N`: o log da etapa a partir do deslocamento em bytes do
 * arquivo (zero sem `offset`). Fechado para o visitante com o link da agenda, como o detalhe de deploy.
 */
export function readDeployLogRoute(read: Pick<ReadDeployLogUseCase, "execute">): ApiRoute {
  return {
    ...readDeployLogOperation,
    handler: async ({ params, query, actor }): Promise<DeployStepLogRead> => {
      const offset = parseOffset(query.offset);
      const log = await read.execute(params.runId as string, params.stepId as string, offset, actor);
      if (!log) throw new HttpError(404, "Run or step not found");
      return log;
    },
  };
}

/** `GET /api/tasks/:taskId/deploy/steps/:stepId/log`: a mesma leitura pelo caminho antigo. */
export function readTaskDeployLogRoute(read: Pick<ReadDeployLogUseCase, "execute">): ApiRoute {
  return {
    ...readTaskDeployLogOperation,
    handler: async ({ params, query, actor }): Promise<DeployStepLogRead> => {
      const offset = parseOffset(query.offset);
      const log = await read.execute(params.taskId as string, params.stepId as string, offset, actor);
      if (!log) throw new HttpError(404, "Task or step not found");
      return log;
    },
  };
}
