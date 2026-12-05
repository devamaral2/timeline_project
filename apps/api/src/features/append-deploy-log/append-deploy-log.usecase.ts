import type { DeployLogAppendResult, DeployLogChunkInput } from "@repo/contracts";
import { DeployRunInterruptedError } from "../../api-core/deploy/deploy-lifecycle";
import { DeployLogRemovedError, type DeployRuns } from "../../api-core/deploy/deploy-runs";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O resultado do pedaco: anexou ou ja estava la (`size` e o tamanho atual), buraco (a API ainda tem `size`) ou nada a que anexar. */
export type AppendDeployLogOutcome =
  | { outcome: "ok"; result: DeployLogAppendResult }
  | { outcome: "gap"; size: number }
  | { outcome: "unknown" };

/**
 * O pedaco de log da etapa que o pipeline local manda (ADR 0031): anexa so no deslocamento em que a API esta, ignora o
 * que ja tem e recusa o buraco dizendo o tamanho, para o relator reenviar dali. Quem chama e a chave de dispositivo do
 * dono; a execucao e do dono dela. A execucao ja interrompida e final: o pedaco tardio e recusado (410), e tambem o da execucao cujo log a retencao removeu.
 */
export class AppendDeployLogUseCase {
  constructor(
    private readonly runs: Pick<DeployRuns, "appendLog">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(runId: string, stepId: string, chunk: DeployLogChunkInput, actor: AuthenticatedUser): Promise<AppendDeployLogOutcome> {
    const appended = await this.runs.appendLog({ userId: actor.userId, runId, stepId, ...chunk, receivedAt: this.clock() });
    if (appended.outcome === "unknown") return { outcome: "unknown" };
    if (appended.outcome === "interrupted") throw new DeployRunInterruptedError();
    if (appended.outcome === "removed") throw new DeployLogRemovedError();
    if (appended.outcome === "gap") return { outcome: "gap", size: appended.size };
    return { outcome: "ok", result: { size: appended.size } };
  }
}
