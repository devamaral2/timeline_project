import type { DeployStepLogRead } from "@repo/contracts";
import type { DeployRunReports } from "../../api-core/deploy-reports/deploy-run-reports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * A leitura do log de uma etapa a partir de um deslocamento (ADR 0031): o texto novo, o proximo deslocamento, se o teto
 * cortou e se a etapa ainda roda. So o dono le. Devolve `null` quando a execucao nao existe, nao e do dono, nao e de
 * deploy ou nao tem essa etapa.
 */
export class ReadDeployLogUseCase {
  constructor(private readonly reports: Pick<DeployRunReports, "readLog">) {}

  async execute(runId: string, stepId: string, offset: number, actor: AuthenticatedUser): Promise<DeployStepLogRead | null> {
    return (await this.reports.readLog(actor.userId, runId, stepId, offset)) ?? null;
  }
}
