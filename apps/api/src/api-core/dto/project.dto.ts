import type { ProjectDto, ProjectInfoDto } from "@repo/contracts";
import type { ProjectDetails, ProjectRef } from "../../domain";

export function toProjectDto(project: ProjectRef): ProjectDto {
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    ...(project.glyph ? { glyph: project.glyph } : {}),
    ...(project.color ? { color: project.color } : {}),
  };
}

export function toProjectInfoDto(project: ProjectDetails): ProjectInfoDto {
  return {
    ...toProjectDto(project),
    description: project.description,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}
