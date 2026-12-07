import type { ProjectColorId, ProjectDto, ProjectGlyphId, ProjectInfoDto, ProjectMarkDto } from "@repo/contracts";
import type { ProjectDetails, ProjectMark, ProjectRef } from "../../domain";

/**
 * Os ids da marca vem do catalogo no banco; os tipos do contrato ainda sao as listas fechadas, que o #299 troca por
 * texto, entao a conversao e feita so aqui.
 */
function toProjectMarkDto(mark: ProjectMark): ProjectMarkDto {
  return { glyph: mark.glyph as ProjectGlyphId, hue: mark.hue };
}

export function toProjectDto(project: ProjectRef): ProjectDto {
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    ...toProjectMarkDto(project),
    glyphChosen: project.glyphChosen,
    ...(project.color ? { color: project.color as ProjectColorId } : {}),
  };
}

export function toProjectInfoDto(project: ProjectDetails): ProjectInfoDto {
  return {
    ...toProjectDto(project),
    description: project.description,
    automatic: toProjectMarkDto(project.automatic),
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}
