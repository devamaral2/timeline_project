import { Artifact } from "../artifacts/entities/artifact.entity";
import type { ArtifactModel } from "../artifacts/value-objects/artifact-model";
import { ProjectNotFoundError } from "../projects/errors/project.errors";
import type { ProjectQuery } from "../projects/ports/project-query";
import type { ArtifactRepository } from "../artifacts/ports/artifact-repository";
import type { TaskCardQuery } from "../tasks/ports/task-card-query";
import type { TaskRepository } from "../tasks/ports/task-repository";
import { Task } from "../tasks/entities/task.entity";
import type { TaskPriority, TaskStatus } from "../sets";

export interface AgentWorkspaceDependencies {
  tasks: TaskRepository;
  artifacts: ArtifactRepository;
  taskCards: Pick<TaskCardQuery, "tracked">;
  projects: Pick<ProjectQuery, "find">;
}

/** De quem e a escrita e que chave a protege: a execucao que a faz e a chave derivada dela e da chamada de ferramenta. */
export interface AgentWriteContext {
  userId: string;
  /** O id da execucao (`agent_runs`), gravado em `created_by_run_id`. */
  runId: string;
  /** Repetir a chave do mesmo usuario devolve o que ja foi gravado em vez de gravar outra vez. */
  idempotencyKey: string;
  /** O projeto do pedido; ele precisa ser do usuario. Ausente, quem grava resolve (`diario`). */
  projectId?: string;
}

export interface AgentTaskInput extends AgentWriteContext {
  name: string;
  description?: string;
  priority?: TaskPriority;
  startedAt?: Date;
  tags?: string[];
}

export interface AgentArtifactInput extends AgentWriteContext {
  name: string;
  /** Markdown: o artefato nasce como texto livre. */
  body: string;
  tags?: string[];
  /** A IA que escreveu o conteudo, quando o servidor a conhece. */
  model?: ArtifactModel;
}

export interface AgentTaskSummary {
  id: string;
  name: string;
  status: TaskStatus | undefined;
  projectId: string | undefined;
  startedAt: Date | undefined;
}

export interface AgentArtifactSummary {
  id: string;
  name: string;
  type: string;
  projectId: string | null | undefined;
  createdByRunId: string | undefined;
}

export interface TaskSearch {
  userId: string;
  text?: string;
  projectId?: string;
  limit?: number;
}

export interface ArtifactSearch {
  userId: string;
  text?: string;
  projectId?: string;
  limit?: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const clamp = (limit: number | undefined) => Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

/**
 * O que um agente pode fazer em `app.db`: consultar e criar tarefas e artefatos do usuario da execucao. Toda criacao grava
 * `created_by_run_id` e a chave de idempotencia; quem reenvia a mesma chave (o retry, o worker atrasado que acorda depois
 * de outro ter assumido) recebe o que ja existe, sem duplicar. O agente cria tarefas e artefatos de pessoa: o ator `agent`
 * e das conversas de agente que `agent_runs` substitui.
 */
export class AgentWorkspace {
  constructor(private readonly dependencies: AgentWorkspaceDependencies) {}

  async createTask(input: AgentTaskInput): Promise<{ task: Task; replayed: boolean }> {
    await this.assertProject(input.userId, input.projectId);
    const fresh = Task.create({
      userId: input.userId,
      name: input.name,
      description: input.description,
      status: "todo",
      priority: input.priority,
      startedAt: input.startedAt,
      tags: input.tags,
      projectId: input.projectId,
      createdByRunId: input.runId,
      idempotencyKey: input.idempotencyKey,
    });
    const saved = await this.dependencies.tasks.save(fresh);
    return { task: saved, replayed: saved.id !== fresh.id };
  }

  async createArtifact(input: AgentArtifactInput): Promise<{ artifact: Artifact; replayed: boolean }> {
    await this.assertProject(input.userId, input.projectId);
    const fresh = Artifact.create({
      userId: input.userId,
      name: input.name,
      type: "text",
      data: { body: input.body },
      tags: input.tags,
      model: input.model,
      projectId: input.projectId,
      createdByRunId: input.runId,
      idempotencyKey: input.idempotencyKey,
    });
    const saved = await this.dependencies.artifacts.save(fresh);
    return { artifact: saved, replayed: saved.id !== fresh.id };
  }

  async findTasks(search: TaskSearch): Promise<AgentTaskSummary[]> {
    const limit = clamp(search.limit);
    const text = search.text?.trim().toLowerCase();
    const cards = await this.dependencies.taskCards.tracked({
      userId: search.userId,
      projectId: search.projectId,
      q: text ? text : undefined,
      limit,
    });
    return cards.slice(0, limit).map(({ task }) => ({
      id: task.id,
      name: task.name,
      status: task.status,
      projectId: task.projectId ?? undefined,
      startedAt: task.startedAt,
    }));
  }

  async findArtifacts(search: ArtifactSearch): Promise<AgentArtifactSummary[]> {
    const text = search.text?.trim().toLowerCase();
    const all = await this.dependencies.artifacts.listByUserId(search.userId);
    return all
      .filter((artifact) => search.projectId === undefined || artifact.projectId === search.projectId)
      .filter((artifact) => !text || artifact.name.toLowerCase().includes(text))
      .slice(0, clamp(search.limit))
      .map((artifact) => ({
        id: artifact.id,
        name: artifact.name,
        type: artifact.type,
        projectId: artifact.projectId,
        createdByRunId: artifact.createdByRunId,
      }));
  }

  private async assertProject(userId: string, projectId: string | undefined): Promise<void> {
    if (projectId === undefined) return;
    if (!(await this.dependencies.projects.find(userId, projectId))) throw new ProjectNotFoundError();
  }
}
