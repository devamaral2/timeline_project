import type { ProjectInfoDto } from "@repo/contracts";
import { toProjectInfoDto } from "../../api-core/dto/project.dto";
import {
  normalizeProjectColor,
  normalizeProjectDescription,
  normalizeProjectGlyph,
  normalizeProjectRepository,
  ProjectValidationError,
  type ProjectUpdate,
} from "@repo/domain";
import type { ProjectRepository } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class UpdateProjectUseCase {
  constructor(private readonly projects: Pick<ProjectRepository, "update">) {}

  /** Troca a descricao, o glifo, a cor e/ou o repositorio de um projeto do usuario (o `diario` tambem pode). O nome nao muda. */
  async execute(
    input: { projectId: string; description?: unknown; glyph?: unknown; color?: unknown; repository?: unknown },
    actor: AuthenticatedUser,
  ): Promise<ProjectInfoDto> {
    const patch: ProjectUpdate = {};
    if (input.description !== undefined) patch.description = normalizeProjectDescription(input.description);
    if (input.glyph !== undefined) patch.glyph = normalizeProjectGlyph(input.glyph);
    if (input.color !== undefined) patch.color = normalizeProjectColor(input.color);
    if (input.repository !== undefined) patch.repository = input.repository === null ? null : normalizeProjectRepository(input.repository);
    if (Object.keys(patch).length === 0) {
      throw new ProjectValidationError("At least one project field must be provided");
    }
    return toProjectInfoDto(await this.projects.update(actor.userId, input.projectId, patch));
  }
}
