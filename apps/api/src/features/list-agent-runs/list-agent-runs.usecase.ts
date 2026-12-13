import type { AgentRunDto } from "@repo/contracts";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export interface ListAgentRunsInput {
  projectId?: string;
  limit?: number;
}

/** As execucoes do usuario, da mais nova para a mais antiga, com o filtro opcional por projeto. */
export class ListAgentRunsUseCase {
  constructor(private readonly runtime: AgentRuntimeClient) {}

  async execute(input: ListAgentRunsInput, actor: AuthenticatedUser): Promise<AgentRunDto[]> {
    return (await this.runtime.listRuns(actor.userId, input)).map(toAgentRunDto);
  }
}
