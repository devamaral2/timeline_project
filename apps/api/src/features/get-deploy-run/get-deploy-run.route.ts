import type { DeployRunSnapshot } from "@repo/contracts";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { GetDeployRunUseCase } from "./get-deploy-run.usecase";

export const getDeployRunOperation = {
  method: "GET",
  path: "/api/agent-runs/:runId/deploy",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** Compat por um slice (S23): as telas que ainda leem `/api/tasks/:taskId/deploy` passam o id da execucao. Sai em S28/S33. */
export const getTaskDeployRunOperation = {
  method: "GET",
  path: "/api/tasks/:taskId/deploy",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/agent-runs/:runId/deploy`: o detalhe da execucao de deploy (o instantaneo que o pipeline relatou). Fica
 * fechado para o visitante com o link da agenda: o deploy nao e do que ele le.
 */
export function getDeployRunRoute(getDeployRun: Pick<GetDeployRunUseCase, "execute">): ApiRoute {
  return {
    ...getDeployRunOperation,
    handler: async ({ params, actor }): Promise<DeployRunSnapshot> => {
      const snapshot = await getDeployRun.execute(params.runId as string, actor);
      if (!snapshot) throw new HttpError(404, "Agent run not found");
      return snapshot;
    },
  };
}

/** `GET /api/tasks/:taskId/deploy`: a mesma leitura pelo caminho antigo, onde `taskId` e o id da execucao. */
export function getTaskDeployRunRoute(getDeployRun: Pick<GetDeployRunUseCase, "execute">): ApiRoute {
  return {
    ...getTaskDeployRunOperation,
    handler: async ({ params, actor }): Promise<DeployRunSnapshot> => {
      const snapshot = await getDeployRun.execute(params.taskId as string, actor);
      if (!snapshot) throw new HttpError(404, "Task not found");
      return snapshot;
    },
  };
}
