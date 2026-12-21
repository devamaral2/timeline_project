import type { ProjectDto } from "@repo/contracts";
import { toProjectDto } from "../../api-core/dto/project.dto";
import { normalizeProjectName } from "@repo/domain";
import type { ProjectRepository } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class CreateProjectUseCase {
  constructor(private readonly projects: ProjectRepository) {}

  /** Cria um projeto do usuario pelo nome (sem os espacos das pontas, de 1 a 60 caracteres, unico sem distinguir maiusculas). */
  async execute(input: { name: unknown }, actor: AuthenticatedUser, createdByRunId?: string): Promise<ProjectDto> {
    const name = normalizeProjectName(input.name);
    return toProjectDto(await this.projects.create(actor.userId, name, createdByRunId));
  }
}
