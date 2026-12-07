import type { ProjectDto, ProjectInfoDto, ProjectMarkDto } from "@repo/contracts";
import type { ProjectDetails, ProjectMark, ProjectRef } from "../../domain";

function toProjectMarkDto(mark: ProjectMark): ProjectMarkDto {
  return { glyph: mark.glyph, hue: mark.hue };
}

export function toProjectDto(project: ProjectRef): ProjectDto {
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    ...toProjectMarkDto(project),
    glyphChosen: project.glyphChosen,
    ...(project.color ? { color: project.color } : {}),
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
