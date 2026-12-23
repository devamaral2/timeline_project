import type { DataOrigin } from "@repo/contracts/data-origin";
import { originAfter } from "../provenance";
import { Artifact } from "../artifacts/entities/artifact.entity";
import { ArtifactNotFoundError } from "../artifacts/errors/artifact.errors";
import type { ArtifactModel } from "../artifacts/value-objects/artifact-model";
import { ProjectNotFoundError } from "../projects/errors/project.errors";
import { TaskNotFoundError } from "../tasks/errors/task.errors";
import type { EntityBatchWriter } from "./ports/entity-batch-writer";
import { EntityBatchConflictError } from "./errors/entity-batch.errors";
import {
  AgentChangeStager,
  type AgentChangesInput,
  type AgentChangesResult,
} from "./agent-changes";
import { AgentCustomArtifacts } from "./agent-custom-artifacts";
import {
  reviseArtifactWith,
  reviseTaskWith,
  type AgentArtifactFields,
  type AgentTaskFields,
  type PlaceResolver,
} from "./agent-edits";
import type { CustomTypeRepository } from "../artifacts/ports/custom-type-repository";
import type { WorkoutCatalog } from "../artifacts/ports/workout-catalog";
import type { TranscriptionRequestPlanner } from "./ports/transcription-planner";
import type { RecurrenceRepository } from "../recurrences/ports/recurrence-repository";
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
  projects: Pick<ProjectQuery, "find" | "list">;
  /** Os exercicios globais, que dao o nome do treino que o agente edita. Ausente, ele nao edita treinos. */
  workouts?: Pick<WorkoutCatalog, "findActiveByCodes">;
  /** Pede a transcricao do video do YouTube que uma nota so guarda. Ausente, a nota fica como nota. */
  transcriptions?: TranscriptionRequestPlanner;
  /** As series que o agente altera. Ausente, ele nao altera series. */
  recurrences?: Pick<RecurrenceRepository, "findById">;
  /** Os tipos de artefato da pessoa. Ausente, o agente nao os ve nem os cria. */
  customTypes?: CustomTypeRepository;
  /** Grava as edicoes e os lotes numa transacao so; e o mesmo escritor do lote dos pedidos de IA (ADR 0020). */
  batchWriter: EntityBatchWriter;
  /** Procura no mapa o endereco do lugar dito. Ausente, o local fica como foi dito. */
  places?: PlaceResolver;
  /** O relogio das tarefas sem horario dito; nos testes, um fixo. */
  clock?: () => Date;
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
  /** A classe da execucao que escreve (ADR 0082). */
  origin: DataOrigin;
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
  origin: DataOrigin;
}

export interface AgentArtifactSummary {
  id: string;
  name: string;
  type: string;
  projectId: string | null | undefined;
  createdByRunId: string | undefined;
  origin: DataOrigin;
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
  /** Os tipos de artefato da pessoa (ADR 0074), quando o espaco os alcanca. */
  readonly custom: AgentCustomArtifacts | undefined;

  constructor(private readonly dependencies: AgentWorkspaceDependencies) {
    const { customTypes, artifacts, projects } = dependencies;
    this.custom = customTypes && new AgentCustomArtifacts(customTypes, artifacts, projects);
  }

  /** O mesmo espaco sem a busca no mapa: o lugar dito fica como texto, e nada dele sai do app. */
  withoutPlaces(): AgentWorkspace {
    return new AgentWorkspace({ ...this.dependencies, places: undefined });
  }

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
      origin: originAfter(input.origin, { origin: "model", contentRewritten: true }),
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
      origin: originAfter(input.origin, { origin: "model", contentRewritten: true }),
    });
    const saved = await this.dependencies.artifacts.save(fresh);
    return { artifact: saved, replayed: saved.id !== fresh.id };
  }

  /**
   * Muda uma tarefa de pessoa do usuario. Os valores sao absolutos: repetir a mesma edicao (o retry, o worker atrasado) nao
   * muda nada e devolve `changed: false`, sem conflito de revisao. Uma escrita de outro entre a leitura e a gravacao e lida de
   * novo uma vez. Tarefa de outro usuario, de agente ou que nao existe e "nao encontrada", sem revelar qual.
   */
  async updateTask(input: AgentTaskFields & { userId: string; id: string; origin: DataOrigin }): Promise<{ task: Task; changed: boolean }> {
    const { userId, id, origin, ...fields } = input;
    await this.assertProject(userId, fields.projectId);
    return retryOnConflict(async () => {
      const current = await this.humanTask(userId, id);
      const revised = await reviseTaskWith(current, fields, this.dependencies.places, this.dependencies.clock?.());
      if (!revised) return { task: current, changed: false };
      const entity = revised.signedBy(origin);
      await this.dependencies.batchWriter.commit({
        userId,
        origin,
        tasks: [{ op: "update", entity, expectedRevision: current.revision }],
        artifacts: [],
      });
      return { task: entity, changed: true };
    });
  }

  /** Muda um artefato do usuario (os mesmos principios de `updateTask`); o que cada tipo aceita esta em `AgentArtifactFields`. */
  async updateArtifact(
    input: AgentArtifactFields & { userId: string; id: string; origin: DataOrigin },
  ): Promise<{ artifact: Artifact; changed: boolean }> {
    const { userId, id, origin, ...fields } = input;
    await this.assertProject(userId, fields.projectId);
    return retryOnConflict(async () => {
      const current = await this.ownedArtifact(userId, id);
      const revised = await reviseArtifactWith(current, fields, this.dependencies);
      if (!revised) return { artifact: current, changed: false };
      const entity = revised.signedBy(origin);
      await this.dependencies.batchWriter.commit({
        userId,
        origin,
        tasks: [],
        artifacts: [{ op: "update", entity, expectedRevision: current.revision }],
      });
      return { artifact: entity, changed: true };
    });
  }

  /**
   * O lote de uma chamada de ferramenta: criacoes e edicoes de tarefas e artefatos numa transacao so (ADR 0020: a refeicao com o
   * alimento ligado, a nota ligada a tarefa). Ha uma chave por coisa criada (`input.writeKey(posicao)`): repetir a chamada
   * (o retry, o worker atrasado) nao grava nada e devolve o que ja existia. Nao ha remocao. Se uma edicao conflita com a
   * revisao de outra escrita, o lote e preparado de novo uma vez.
   */
  async applyChanges(input: AgentChangesInput): Promise<AgentChangesResult> {
    const dependencies = { ...this.dependencies };
    const attempt = async (): Promise<{ stager: AgentChangeStager; stored: Awaited<ReturnType<EntityBatchWriter["commit"]>> }> => {
      const stager = new AgentChangeStager(dependencies, input);
      await stager.stage();
      if (stager.isEmpty) return { stager, stored: {} };
      return { stager, stored: await this.dependencies.batchWriter.commit(stager.toBatch()) };
    };
    let done: Awaited<ReturnType<typeof attempt>>;
    try {
      done = await attempt();
    } catch (error) {
      if (!(error instanceof EntityBatchConflictError)) throw error;
      done = await attempt();
    }
    await done.stager.afterCommit(done.stored.replayed !== undefined);
    return done.stager.result(done.stored.replayed);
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
      origin: task.origin,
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
        origin: artifact.origin,
      }));
  }

  /** So tarefas de pessoa do usuario: os pedidos e os passos do agente nao sao alvo de edicao. */
  private async humanTask(userId: string, id: string): Promise<Task> {
    const task = await this.dependencies.tasks.findById(id);
    if (!task || task.userId !== userId) throw new TaskNotFoundError(`Task not found: ${id}`);
    return task;
  }

  private async ownedArtifact(userId: string, id: string): Promise<Artifact> {
    const artifact = await this.dependencies.artifacts.findById(id);
    if (!artifact || artifact.userId !== userId) throw new ArtifactNotFoundError(`Artifact not found: ${id}`);
    return artifact;
  }

  private async assertProject(userId: string, projectId: string | undefined): Promise<void> {
    if (projectId === undefined) return;
    if (!(await this.dependencies.projects.find(userId, projectId))) throw new ProjectNotFoundError();
  }
}

/** Uma escrita de outro entre a leitura e a gravacao: le de novo uma vez, e a segunda recusa vale. */
async function retryOnConflict<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof EntityBatchConflictError)) throw error;
    return attempt();
  }
}
