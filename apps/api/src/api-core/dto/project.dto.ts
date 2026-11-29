import type { ProjectInfoDto } from "@repo/contracts";
import type { ProjectDetails } from "../../domain";

export function toProjectInfoDto(project: ProjectDetails): ProjectInfoDto {
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    description: project.description,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}
