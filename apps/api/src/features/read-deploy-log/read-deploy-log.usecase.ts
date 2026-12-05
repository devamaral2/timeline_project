import type { DeployStepLogRead } from "@repo/contracts";
import type { DeployRuns } from "../../api-core/deploy/deploy-runs";
import { TaskOwnershipError } from "../../domain/index";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * A leitura do log de uma etapa a partir de um deslocamento (ADR 0031): o texto novo, o proximo deslocamento, se o teto
 * cortou e se a etapa ainda roda. So o dono le, e a resposta de quem nao e dono e a da leitura de tarefa. Devolve `null`
 * quando a tarefa nao existe, nao e de deploy ou nao tem essa etapa.
 */
export class ReadDeployLogUseCase {
  constructor(private readonly runs: Pick<DeployRuns, "readLog">) {}

  async execute(taskId: string, stepId: string, offset: number, actor: AuthenticatedUser): Promise<DeployStepLogRead | null> {
    const found = await this.runs.readLog({ taskId, stepId, offset });
    if (!found) return null;
    if (found.userId !== actor.userId) throw new TaskOwnershipError();
    return found.log ?? null;
  }
}
