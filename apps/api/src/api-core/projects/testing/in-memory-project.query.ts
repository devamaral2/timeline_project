import type { ProjectDetails, ProjectRef, ProjectSummary } from "@repo/domain";
import type { ProjectQuery } from "@repo/domain";
import type { InMemoryTaskDatabase } from "../../tasks/testing/in-memory-task-database";

/** O `diario` de um usuario nos testes sem banco: nasce junto da primeira leitura, com um id que so depende do usuario. */
export function personalProjectOf(userId: string): ProjectRef {
  return { id: `personal-${userId}`, name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };
}

/**
 * `ProjectQuery` sobre o banco de tarefas em memoria. Os testes sem banco so conhecem o `diario`: e nele que toda
 * tarefa cai enquanto nada escolhe o projeto.
 */
export class InMemoryProjectQuery implements ProjectQuery {
  constructor(private readonly database?: Pick<InMemoryTaskDatabase, "tasks">) {}

  async list(userId: string): Promise<ProjectRef[]> {
    return [personalProjectOf(userId)];
  }

  async summaries(userId: string): Promise<ProjectSummary[]> {
    return [{ ...personalProjectOf(userId), description: "", repository: null, computers: [] }];
  }

  async computersOf(): Promise<ProjectSummary["computers"]> {
    return [];
  }

  /** So o `diario` do proprio usuario, sem descricao. */
  async find(userId: string, projectId: string): Promise<ProjectDetails | undefined> {
    const personal = personalProjectOf(userId);
    if (projectId !== personal.id) return undefined;
    const automatic = { glyph: personal.glyph, hue: personal.hue };
    return { ...personal, description: "", repository: null, automatic, createdAt: new Date(0), updatedAt: new Date(0) };
  }

  /** Resolve so os `diario`, pelo id que `personalProjectOf` monta. */
  async byIds(ids: readonly string[]): Promise<Map<string, ProjectRef>> {
    return new Map(
      ids.filter((id) => id.startsWith("personal-")).map((id) => [id, personalProjectOf(id.slice("personal-".length))]),
    );
  }

  async ofTasks(taskIds: readonly string[]): Promise<Map<string, ProjectRef>> {
    const found = new Map<string, ProjectRef>();
    for (const task of this.database?.tasks ?? []) {
      if (taskIds.includes(task.id)) found.set(task.id, personalProjectOf(task.userId));
    }
    return found;
  }
}
