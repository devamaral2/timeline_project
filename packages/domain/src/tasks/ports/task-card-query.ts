import type { ProjectRef } from "../../projects/types/project";
import type { Recurrence } from "../../recurrences/entities/recurrence.entity";
import type { TaskPriority, TaskStatus } from "../../sets";
import type { Task } from "../entities/task.entity";

/** O que o cartao da agenda e da lista de tarefas mostra de uma tarefa. */
export interface TaskCard {
  task: Task;
  /** O projeto da tarefa. */
  project: ProjectRef;
  /** Os tipos dos artefatos da tarefa, na ordem em que aparecem. */
  artifactTypes: string[];
  /** A serie de que a tarefa e uma ocorrencia, para o cartao mostrar a regra. */
  recurrence?: Recurrence;
}

/** A janela da agenda: tarefas com inicio, sem as longas e sem as canceladas. */
export interface AgendaQueryParams {
  userId: string;
  from?: Date;
  to?: Date;
  kind?: string;
  tag?: string;
  projectId?: string;
  cursor?: string;
  limit: number;
}

export interface AgendaPage {
  items: TaskCard[];
  nextCursor?: string;
}

/** A lista de tarefas: tarefas com status, incluindo as longas. */
export interface TrackedQueryParams {
  userId: string;
  status?: TaskStatus[];
  priority?: TaskPriority[];
  tag?: string;
  projectId?: string;
  /** Busca no nome, sem diferenciar maiusculas. Ja normalizada (minuscula). */
  q?: string;
  /** Janela sobre o inicio planejado, ou o fim planejado quando nao ha inicio. Tarefa sem as duas datas fica de fora. */
  from?: Date;
  to?: Date;
  /** So as tarefas longas, ou so as que nao sao. */
  longRunning?: boolean;
  limit?: number;
}

/** A lista Sem status: as tarefas de referencia (sem status) que comecam em `from` ou depois. */
export interface ReferenceQueryParams {
  userId: string;
  from: Date;
  /** No maximo isto, do inicio mais proximo para o mais distante. */
  limit: number;
}

/** As leituras que alimentam o cartao da agenda e da lista de tarefas. */
export interface TaskCardQuery {
  /** Do mais novo para o mais antigo, em paginas. */
  agenda(params: AgendaQueryParams): Promise<AgendaPage>;
  /** Uma serie aparece uma vez so, pela proxima ocorrencia em aberto. */
  tracked(params: TrackedQueryParams): Promise<TaskCard[]>;
  /** As tarefas de referencia (sem status) com inicio em `from` ou depois, pelo inicio crescente. */
  reference(params: ReferenceQueryParams): Promise<TaskCard[]>;
  /**
   * As tarefas vivas de um projeto, da mexida mais recentemente para a mais antiga: as `limit`
   * primeiras e quantas sao ao todo. Uma serie aparece uma vez so (a ocorrencia em aberto mais antiga ou, sem
   * nenhuma, a ultima); a ocorrencia destacada aparece por si.
   */
  ofProject(userId: string, projectId: string, limit: number): Promise<{ items: TaskCard[]; total: number }>;
  /** Os cartoes das tarefas vivas entre os ids, na ordem dos ids. */
  cardsOf(taskIds: readonly string[]): Promise<TaskCard[]>;
}
