import type { DeployRunSnapshot } from "@repo/contracts";
import type { DeployRunReports } from "../../api-core/deploy-reports/deploy-run-reports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * A leitura do detalhe de deploy da execucao (ADR 0031): o ultimo instantaneo que o pipeline relatou, sem texto de log.
 * So o dono le, e a execucao de outro e a que nao existe respondem igual (`null`, que vira 404). Devolve `null` tambem
 * quando a execucao nao e de deploy.
 */
export class GetDeployRunUseCase {
  constructor(private readonly reports: Pick<DeployRunReports, "detail">) {}

  async execute(runId: string, actor: AuthenticatedUser): Promise<DeployRunSnapshot | null> {
    return (await this.reports.detail(actor.userId, runId)) ?? null;
  }
}
