import type { DeployRunReportResult } from "@repo/contracts";
import { deployRunSnapshotSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { DEPLOY_RUN_ID_PATTERN } from "../../api-core/deploy/deploy-runs";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ReportDeployRunUseCase } from "./report-deploy-run.usecase";

export const reportDeployRunOperation = {
  method: "PUT",
  path: "/api/deploy-report/runs/:runId",
  status: 200,
  authentication: "deploy-device-key",
} as const satisfies ApiRouteOperation;

/**
 * `PUT /api/deploy-report/runs/:runId`: o pipeline local relata o estado inteiro da execucao. A primeira vez cria a
 * tarefa de deploy; as seguintes substituem o estado (reenviar e seguro). O gateway so abre o prefixo para a chave de
 * dispositivo com a permissao de deploy, e a rota recusa quem nao a traz.
 */
export function reportDeployRunRoute(report: Pick<ReportDeployRunUseCase, "execute">): ApiRoute {
  return {
    ...reportDeployRunOperation,
    handler: ({ params, body, actor }): Promise<DeployRunReportResult> => {
      const runId = params.runId ?? "";
      if (!DEPLOY_RUN_ID_PATTERN.test(runId)) throw new InvalidInputError("runId is not a valid run identity");
      const parsed = deployRunSnapshotSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return report.execute(runId, parsed.data, actor);
    },
  };
}
