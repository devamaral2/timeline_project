import type { CancelAgentRunResultDto } from "@repo/contracts";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * Pede o cancelamento. A execucao que ainda espera para na hora; a que roda no worker, outro processo, para quando o worker
 * ve o pedido na consulta do cancelamento (2 s por padrao), e a resposta diz a espera de pior caso (`maxLatencyMs`).
 */
export class CancelAgentRunUseCase {
  constructor(private readonly runtime: AgentRuntimeClient) {}

  async execute(runId: string, actor: AuthenticatedUser): Promise<CancelAgentRunResultDto> {
    const result = await this.runtime.cancelRun(actor.userId, runId);
    if (!result) throw new NotFoundError("Agent run not found");
    return result;
  }
}
