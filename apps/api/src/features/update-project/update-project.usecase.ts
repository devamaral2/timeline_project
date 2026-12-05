import type { ProjectInfoDto } from "@repo/contracts";
import { toProjectInfoDto } from "../../api-core/dto/project.dto";
import {
  normalizeProjectColor,
  normalizeProjectDescription,
  normalizeProjectGlyph,
  ProjectValidationError,
  type ProjectUpdate,
} from "../../domain";
import type { ProjectRepository } from "../../domain/ports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class UpdateProjectUseCase {
  constructor(private readonly projects: Pick<ProjectRepository, "update">) {}

  /** Troca a descricao, o glifo e/ou a cor de um projeto do usuario (o `diario` tambem pode). O nome nao muda. */
  async execute(
    input: { projectId: string; description?: unknown; glyph?: unknown; color?: unknown },
    actor: AuthenticatedUser,
  ): Promise<ProjectInfoDto> {
    const patch: ProjectUpdate = {};
    if (input.description !== undefined) patch.description = normalizeProjectDescription(input.description);
    if (input.glyph !== undefined) patch.glyph = normalizeProjectGlyph(input.glyph);
    if (input.color !== undefined) patch.color = normalizeProjectColor(input.color);
    if (patch.description === undefined && patch.glyph === undefined && patch.color === undefined) {
      throw new ProjectValidationError("At least one project field must be provided");
    }
    return toProjectInfoDto(await this.projects.update(actor.userId, input.projectId, patch));
  }
}
