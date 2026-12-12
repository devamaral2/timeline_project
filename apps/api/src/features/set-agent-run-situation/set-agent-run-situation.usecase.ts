import { type AgentRunDto, isFinishedAgentRun, type TaskSituation } from "@repo/contracts";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * A revisao do usuario sobre a execucao que terminou (Para revisar, Guardada, Revisada), gravada em `meta.situation`.
 * Qualquer das tres vale a partir de qualquer uma; vale a ultima gravacao. So a execucao que acabou aceita: uma aberta e
 * 409. Execucao inexistente e de outro usuario respondem igual (404).
 */
export class SetAgentRunSituationUseCase {
  constructor(private readonly runtime: Pick<AgentRuntimeClient, "getRun" | "setRunMeta">) {}

  async execute(input: { runId: string; situation: TaskSituation }, actor: AuthenticatedUser): Promise<AgentRunDto> {
    const run = await this.runtime.getRun(actor.userId, input.runId);
    if (!run) throw new NotFoundError("Agent run not found");
    if (!isFinishedAgentRun(run.status)) throw new ConflictError("The agent run is still open and takes no situation yet");
    const updated = await this.runtime.setRunMeta(actor.userId, run.id, { situation: input.situation });
    if (!updated) throw new NotFoundError("Agent run not found");
    return toAgentRunDto(updated);
  }
}
