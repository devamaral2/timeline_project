import type { ProjectDetails, ProjectRef, ProjectUpdate } from "../types/project";

/** A escrita de projetos. A leitura fica em `ProjectQuery`. */
export interface ProjectRepository {
  /**
   * Cria o projeto de um usuario, com o nome ja normalizado. `ProjectNameTakenError` quando o usuario ja tem um com
   * esse nome, sem distinguir maiusculas de minusculas (o `diario` conta, mesmo antes de existir a linha dele).
   */
  create(userId: string, name: string): Promise<ProjectRef>;
  /** Atualiza descricao, glifo e/ou cor ja normalizados. `ProjectNotFoundError` quando o projeto nao e do usuario. */
  update(userId: string, projectId: string, patch: ProjectUpdate): Promise<ProjectDetails>;
}
