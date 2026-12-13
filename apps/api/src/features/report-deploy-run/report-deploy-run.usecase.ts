import type { DeployRunReportResult, DeployRunSnapshot } from "@repo/contracts";
import type { DeployRunReports } from "../../api-core/deploy-reports/deploy-run-reports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * O relato do estado da execucao de deploy (ADR 0031): o pipeline local manda o instantaneo inteiro, e a API cria a
 * execucao `deploy` do `agents.db` na primeira vez e a atualiza nas seguintes. Quem chama e a chave de dispositivo do
 * dono (a guarda da rota); a execucao nasce no nome dele. `taskId` do resultado e o id da execucao.
 */
export class ReportDeployRunUseCase {
  constructor(private readonly reports: Pick<DeployRunReports, "report">) {}

  execute(runId: string, snapshot: DeployRunSnapshot, actor: AuthenticatedUser): Promise<DeployRunReportResult> {
    return this.reports.report({ userId: actor.userId, runId, snapshot });
  }
}
