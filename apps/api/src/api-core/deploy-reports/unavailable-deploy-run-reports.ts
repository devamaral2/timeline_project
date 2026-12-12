import { HttpError } from "../../common/http-errors";
import type { DeployRunReports } from "./deploy-run-reports";

const unavailable = (): never => {
  throw new HttpError(503, "The agents database is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: as rotas de deploy existem e respondem 503, em vez de sumirem do documento. */
export const unavailableDeployRunReports: DeployRunReports = {
  report: unavailable,
  appendLog: unavailable,
  detail: unavailable,
  readLog: unavailable,
};
