import type { CreateProjectInput, ProjectDto } from "@repo/contracts";
import { toProjectDto } from "../../api-core/dto/project.dto";
import { normalizeProjectDescription, normalizeProjectName, normalizeProjectRepository } from "@repo/domain";
import type { ProjectRepository } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class CreateProjectUseCase {
  constructor(private readonly projects: ProjectRepository) {}

  /**
   * Cria um projeto do usuario pelo nome (sem os espacos das pontas, de 1 a 60 caracteres, unico sem distinguir maiusculas), com a
   * descricao e o repositorio que ele der. O repositorio e so um dado: nao libera nada ao agente (ADR 0095).
   */
  async execute(input: CreateProjectInput, actor: AuthenticatedUser, createdByRunId?: string): Promise<ProjectDto> {
    const name = normalizeProjectName(input.name);
    const details = {
      ...(input.description === undefined ? {} : { description: normalizeProjectDescription(input.description) }),
      ...(input.repository === undefined ? {} : { repository: normalizeProjectRepository(input.repository) }),
    };
    return toProjectDto(await this.projects.create(actor.userId, name, createdByRunId, details));
  }
}
