import type { ProjectDto } from "@repo/contracts";
import type { ProjectQuery } from "@repo/domain";
import { toProjectDto } from "../../api-core/dto/project.dto";

/** O projeto de uma tarefa agendada; sem projeto, ou com um que ja nao existe, o pessoal do usuario (todo cartao tem um). */
export class ScheduledProjects {
  constructor(private readonly projects: Pick<ProjectQuery, "list">) {}

  async of(userId: string, projectId: string | null): Promise<ProjectDto> {
    const catalog = await this.projects.list(userId);
    const project = (projectId === null ? undefined : catalog.find((candidate) => candidate.id === projectId)) ?? catalog.find((candidate) => candidate.personal);
    if (!project) throw new Error(`User ${userId} has no personal project`);
    return toProjectDto(project);
  }
}
