import type { AgentRunDetailDto } from "@repo/contracts";
import {
  type ArtifactRepository,
  type CreatedByRunQuery,
  type ProjectQuery,
  type TaskCardQuery,
} from "@repo/domain";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { toArtifactDto } from "../../api-core/dto/artifact.dto";
import { toProjectDto } from "../../api-core/dto/project.dto";
import { toTaskCardDto } from "../../api-core/dto/task.dto";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * O detalhe de uma execucao: ela mesma (do `agents.db`) e, de `app.db`, o projeto dela e as tarefas e os artefatos que ela
 * criou. Sao consultas independentes juntadas aqui, na aplicacao: nao ha `JOIN` entre os bancos.
 */
export class GetAgentRunUseCase {
  constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly projects: Pick<ProjectQuery, "find">,
    private readonly createdByRun: CreatedByRunQuery,
    private readonly taskCards: Pick<TaskCardQuery, "cardsOf">,
    private readonly artifacts: Pick<ArtifactRepository, "findByIds">,
  ) {}

  async execute(runId: string, actor: AuthenticatedUser): Promise<AgentRunDetailDto> {
    const run = await this.runtime.getRun(actor.userId, runId);
    if (!run) throw new NotFoundError("Agent run not found");

    const [project, tasks, artifacts] = await Promise.all([
      run.projectId === null ? undefined : this.projects.find(actor.userId, run.projectId),
      this.createdByRun.taskIdsOf(actor.userId, run.id).then((ids) => this.taskCards.cardsOf(ids)),
      this.createdByRun.artifactIdsOf(actor.userId, run.id).then((ids) => this.artifacts.findByIds(ids)),
    ]);
    return {
      ...toAgentRunDto(run),
      project: project ? toProjectDto(project) : null,
      tasks: tasks.map(toTaskCardDto),
      artifacts: artifacts.map((artifact) => toArtifactDto(artifact)),
    };
  }
}
