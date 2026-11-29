import { ulid } from "ulid";
import { findProjectByName, normalizeProjectName, type ProjectRef } from "../../domain";

/**
 * Os projetos que o agente de escrita cita pelo nome (ADR 0028). Um nome que a pessoa ja tem vale o projeto dele, sem
 * distinguir caixa nem acento; um nome novo vira um projeto a criar, uma vez so, gravado no mesmo lote das entidades:
 * se o passo falha, nenhum projeto sobra.
 */
export class ProjectPlan {
  private readonly planned: ProjectRef[] = [];

  constructor(private readonly catalog: readonly ProjectRef[]) {}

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
  get created(): readonly ProjectRef[] {
    return this.planned;
  }
}
