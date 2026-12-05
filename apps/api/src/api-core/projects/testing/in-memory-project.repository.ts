import {
  ProjectNameTakenError,
  ProjectNotFoundError,
  type ProjectColor,
  type ProjectDetails,
  type ProjectGlyph,
  type ProjectRef,
  type ProjectUpdate,
} from "../../../domain";
import type { ProjectRepository } from "../../../domain/ports";
import { personalProjectOf } from "./in-memory-project.query";

interface StoredProject {
  id: string;
  userId: string;
  name: string;
  personal: boolean;
  description: string;
  glyph: ProjectGlyph | null;
  color: ProjectColor | null;
}

function toRef(project: StoredProject): ProjectRef {
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    ...(project.glyph ? { glyph: project.glyph } : {}),
    ...(project.color ? { color: project.color } : {}),
  };
}

/**
 * `ProjectRepository` sem banco: os projetos de cada usuario numa lista, com o `diario` ja ali (nos testes sem banco
 * ele nasce junto da primeira leitura). O nome repetido e conferido como o banco faz, sem distinguir maiusculas.
 */
export class InMemoryProjectRepository implements ProjectRepository {
  private readonly stored: StoredProject[] = [];
  private sequence = 0;

  async create(userId: string, name: string): Promise<ProjectRef> {
    const taken = [personalProjectOf(userId), ...this.of(userId)].some(
      (project) => project.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw new ProjectNameTakenError(`Project already exists: ${name}`);
    this.sequence += 1;
    const project: StoredProject = {
      id: `project-${this.sequence}`,
      userId,
      name,
      personal: false,
      description: "",
      glyph: null,
      color: null,
    };
    this.stored.push(project);
    return toRef(project);
  }

  async update(userId: string, projectId: string, patch: ProjectUpdate): Promise<ProjectDetails> {
    let entry = this.stored.find((candidate) => candidate.id === projectId && candidate.userId === userId);
    if (!entry) {
      const personal = personalProjectOf(userId);
      if (personal.id !== projectId) throw new ProjectNotFoundError();
      entry = {
        id: personal.id,
        userId,
        name: personal.name,
        personal: true,
        description: "",
        glyph: null,
        color: null,
      };
      this.stored.push(entry);
    }
    if (patch.description !== undefined) entry.description = patch.description;
    if (patch.glyph !== undefined) entry.glyph = patch.glyph;
    if (patch.color !== undefined) entry.color = patch.color;
    return {
      ...toRef(entry),
      description: entry.description,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }

  /** Os projetos criados por `create` para o usuario, na ordem em que nasceram. */
  of(userId: string): ProjectRef[] {
    return this.stored
      .filter((project) => project.userId === userId && !project.personal)
      .map(toRef);
  }
}
