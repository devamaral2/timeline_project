import type { ProjectSummaryDto } from "@repo/contracts";
import { toProjectSummaryDto } from "../../api-core/dto/project.dto";
import type { ProjectQuery } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class ListProjectsUseCase {
  constructor(private readonly projects: Pick<ProjectQuery, "summaries">) {}

  /** Os projetos do usuario: `diario` primeiro e os outros por nome. */
  async execute(actor: AuthenticatedUser): Promise<ProjectSummaryDto[]> {
    return (await this.projects.summaries(actor.userId)).map(toProjectSummaryDto);
  }
}
