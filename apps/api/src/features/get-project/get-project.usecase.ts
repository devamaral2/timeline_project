import type { ProjectDetailDto } from "@repo/contracts";
import { toProjectInfoDto } from "../../api-core/dto/project.dto";
import { toTaskCardDto } from "../../api-core/dto/task.dto";
import {
  NO_RECURRENCES,
  type RecurrenceMaterializer,
} from "../../api-core/recurrences/materialize-recurrences.usecase";
import { ProjectNotFoundError } from "@repo/domain";
import type { ProjectQuery, TaskCardQuery } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ListArtifactsUseCase } from "../list-artifacts/list-artifacts.usecase";

export interface GetProjectInput {
  projectId: string;
  taskLimit: number;
  artifactLimit: number;
}

/** Os detalhes de um projeto do usuario: a descricao e o comeco das listas de tarefas e de artefatos dele. */
export class GetProjectUseCase {
  constructor(
    private readonly projects: Pick<ProjectQuery, "find" | "computersOf">,
    private readonly taskCards: Pick<TaskCardQuery, "ofProject">,
    private readonly listArtifacts: Pick<ListArtifactsUseCase, "execute">,
    private readonly recurrences: RecurrenceMaterializer = NO_RECURRENCES,
  ) {}

  async execute(input: GetProjectInput, actor: AuthenticatedUser): Promise<ProjectDetailDto> {
    const project = await this.projects.find(actor.userId, input.projectId);
    if (!project) throw new ProjectNotFoundError();
    await this.recurrences.materialize(actor.userId);
    const [computers, tasks, artifacts] = await Promise.all([
      this.projects.computersOf(actor.userId, project.id),
      this.taskCards.ofProject(actor.userId, project.id, input.taskLimit),
      // Os artefatos saem da mesma lista da aba Artefatos: a mesma ordem e o mesmo que ela esconde.
      this.listArtifacts.execute({ projectId: project.id }, actor),
    ]);
    return {
      ...toProjectInfoDto(project),
      computers,
      tasks: { items: tasks.items.map(toTaskCardDto), total: tasks.total },
      artifacts: { items: artifacts.slice(0, input.artifactLimit), total: artifacts.length },
    };
  }
}
