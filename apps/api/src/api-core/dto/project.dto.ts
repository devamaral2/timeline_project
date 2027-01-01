import type { ProjectDto, ProjectInfoDto, ProjectMarkDto, ProjectSummaryDto } from "@repo/contracts";
import type { ProjectDetails, ProjectMark, ProjectRef, ProjectSummary } from "@repo/domain";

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
    repository: project.repository,
    automatic: toProjectMarkDto(project.automatic),
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

export function toProjectSummaryDto(project: ProjectSummary): ProjectSummaryDto {
  return { ...toProjectDto(project), description: project.description, repository: project.repository, computers: project.computers };
}
