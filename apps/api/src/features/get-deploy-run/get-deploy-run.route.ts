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
