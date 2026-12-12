import type { AgentRunDto, CreateAgentRunInput } from "@repo/contracts";
import { ProjectNotFoundError, type ProjectQuery } from "@repo/domain";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** Abre uma execucao de agente do usuario, ligada a um projeto dele quando o pedido nomeia um. */
export class CreateAgentRunUseCase {
  constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly projects: Pick<ProjectQuery, "find">,
  ) {}

  async execute(input: CreateAgentRunInput, actor: AuthenticatedUser): Promise<AgentRunDto> {
    // O projeto mora em `app.db` e a execucao em `agents.db`: a ligacao e logica, entao a posse se confere aqui.
    if (input.projectId !== undefined && !(await this.projects.find(actor.userId, input.projectId))) {
      throw new ProjectNotFoundError();
    }
    const run = await this.runtime.createRun({ userId: actor.userId, prompt: input.prompt, projectId: input.projectId });
    return toAgentRunDto(run);
  }
}
