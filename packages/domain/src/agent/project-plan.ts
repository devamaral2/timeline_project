import { ulid } from "ulid";
import type { ProjectRef } from "../projects/types/project";
import { findProjectByName, normalizeProjectName } from "../projects/types/project-name";

/** O que identifica um projeto na hora de acha-lo pelo nome. A marca do que ainda vai nascer e resolvida na gravacao. */
type NamedProject = Pick<ProjectRef, "id" | "name" | "personal">;

/**
 * Os projetos que o agente de escrita cita pelo nome (ADR 0028). Um nome que a pessoa ja tem vale o projeto dele, sem
 * distinguir caixa nem acento; um nome novo vira um projeto a criar, uma vez so, gravado no mesmo lote das entidades:
 * se o lote falha, nenhum projeto sobra.
 */
export class ProjectPlan {
  private readonly planned: NamedProject[] = [];

  constructor(private readonly catalog: readonly NamedProject[]) {}

  /** O id do projeto dito, ou nada quando nenhum foi dito. `ProjectValidationError` para um nome que nao serve. */
  idOf(spoken: string | null | undefined): string | undefined {
    if (!spoken?.trim()) return undefined;
    const found = findProjectByName([...this.catalog, ...this.planned], spoken);
    if (found) return found.id;
    const project = { id: ulid(), name: normalizeProjectName(spoken), personal: false };
    this.planned.push(project);
    return project.id;
  }

  /** Os projetos que o lote precisa criar antes das entidades. */
  get created(): readonly NamedProject[] {
    return this.planned;
  }

  /** O id e de um projeto que este lote cria: ainda nao existe no banco. */
  isPlanned(projectId: string): boolean {
    return this.planned.some((project) => project.id === projectId);
  }
}
