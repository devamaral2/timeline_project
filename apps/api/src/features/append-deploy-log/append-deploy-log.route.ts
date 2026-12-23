import type { DeployLogAppendResult } from "@repo/contracts";
import { DEPLOY_LOG_BODY_LIMIT_BYTES, DEPLOY_LOG_CHUNK_MAX_BYTES } from "@repo/contracts/device-key";
import { deployLogChunkInputSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { DEPLOY_RUN_ID_PATTERN } from "@repo/domain";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { AppendDeployLogUseCase } from "./append-deploy-log.usecase";

export const appendDeployLogOperation = {
  method: "PUT",
  path: "/api/deploy-report/runs/:runId/steps/:stepId/log",
  status: 200,
  authentication: "deploy-device-key",
  inputLimits: { text: { text: DEPLOY_LOG_CHUNK_MAX_BYTES } },
  bodyLimit: DEPLOY_LOG_BODY_LIMIT_BYTES,
} as const satisfies ApiRouteOperation;

/**
 * `PUT /api/deploy-report/runs/:runId/steps/:stepId/log`: um pedaco do log da etapa, por deslocamento em bytes do
 * arquivo. Responde `{ size }` (anexou, ou o pedaco ja estava la) ou 409 com `{ size }` quando ha buraco. Execucao ou
 * etapa que ainda nao existem sao 404: o relator tenta de novo depois do instantaneo.
 */
export function appendDeployLogRoute(append: Pick<AppendDeployLogUseCase, "execute">): ApiRoute {
  return {
    ...appendDeployLogOperation,
    handler: async ({ params, body, actor }): Promise<DeployLogAppendResult> => {
      const runId = params.runId ?? "";
      const stepId = params.stepId ?? "";
      if (!DEPLOY_RUN_ID_PATTERN.test(runId)) throw new InvalidInputError("runId is not a valid run identity");
      if (!DEPLOY_RUN_ID_PATTERN.test(stepId)) throw new InvalidInputError("stepId is not a valid step identity");
      const parsed = deployLogChunkInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      if (Buffer.byteLength(parsed.data.text, "utf8") > DEPLOY_LOG_CHUNK_MAX_BYTES) {
        throw new InvalidInputError(`the log chunk text is above ${DEPLOY_LOG_CHUNK_MAX_BYTES} bytes`);
      }
      const outcome = await append.execute(runId, stepId, parsed.data, actor);
      if (outcome.outcome === "unknown") throw new HttpError(404, "Run or step not found");
      if (outcome.outcome === "gap") throw new HttpError(409, "The log chunk does not start where the stored log ends", { size: outcome.size });
      return outcome.result;
    },
  };
}
