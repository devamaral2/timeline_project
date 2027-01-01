import type { ProjectSummaryDto } from "@repo/contracts";
import { toProjectSummaryDto } from "../../api-core/dto/project.dto";
import type { ProjectQuery } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class ListProjectsUseCase {
  constructor(private readonly projects: Pick<ProjectQuery, "summaries">) {}

  /**
   * Os projetos do usuario: `diario` primeiro e os outros por nome. Os computadores so saem para a sessao, como nas rotas deles: a chave de
   * acesso e o agente tambem leem esta lista, e para eles vem vazio.
   */
  async execute(actor: AuthenticatedUser): Promise<ProjectSummaryDto[]> {
    const person = actor.credential === undefined || actor.credential === "session";
    const projects = (await this.projects.summaries(actor.userId)).map(toProjectSummaryDto);
    return person ? projects : projects.map((project) => ({ ...project, computers: [] }));
  }
}
