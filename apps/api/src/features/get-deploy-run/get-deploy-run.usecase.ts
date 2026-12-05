import type { DeployRunSnapshot } from "@repo/contracts";
import type { DeployRuns } from "../../api-core/deploy/deploy-runs";
import { TaskOwnershipError } from "../../domain/index";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * A leitura do detalhe de deploy da tarefa (ADR 0031): o ultimo instantaneo que o pipeline relatou, sem texto de log.
 * So o dono le, e a resposta de quem nao e dono e a da leitura de tarefa (`GetTaskUseCase`). Devolve `null` quando a
 * tarefa nao existe ou nao e de deploy.
 */
export class GetDeployRunUseCase {
  constructor(private readonly runs: Pick<DeployRuns, "ofTask">) {}

  async execute(taskId: string, actor: AuthenticatedUser): Promise<DeployRunSnapshot | null> {
    const found = await this.runs.ofTask(taskId);
    if (!found) return null;
    if (found.userId !== actor.userId) throw new TaskOwnershipError();
    return found.snapshot;
  }
}
