import type { DeployRunReportResult, DeployRunSnapshot } from "@repo/contracts";
import { deployTaskName, type DeployRuns } from "../../api-core/deploy/deploy-runs";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * O relato do estado da execucao de deploy (ADR 0031): o pipeline local manda o instantaneo inteiro, e a API cria a
 * tarefa de deploy na primeira vez e a atualiza nas seguintes. Quem chama e a chave de dispositivo do dono (a guarda da
 * rota); a tarefa nasce no nome dele.
 */
export class ReportDeployRunUseCase {
  constructor(private readonly runs: DeployRuns) {}

  execute(runId: string, snapshot: DeployRunSnapshot, actor: AuthenticatedUser): Promise<DeployRunReportResult> {
    return this.runs.report({ userId: actor.userId, runId, snapshot, taskName: deployTaskName(new Date(snapshot.startedAt)) });
  }
}
