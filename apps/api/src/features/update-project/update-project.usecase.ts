import type { ProjectInfoDto } from "@repo/contracts";
import { toProjectInfoDto } from "../../api-core/dto/project.dto";
import { normalizeProjectDescription } from "../../domain";
import type { ProjectRepository } from "../../domain/ports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class UpdateProjectUseCase {
  constructor(private readonly projects: Pick<ProjectRepository, "updateDescription">) {}

  /** Troca a descricao de um projeto do usuario (o `diario` tambem tem uma). O nome nao muda. */
  async execute(input: { projectId: string; description: unknown }, actor: AuthenticatedUser): Promise<ProjectInfoDto> {
    const description = normalizeProjectDescription(input.description);
    return toProjectInfoDto(await this.projects.updateDescription(actor.userId, input.projectId, description));
  }
}
