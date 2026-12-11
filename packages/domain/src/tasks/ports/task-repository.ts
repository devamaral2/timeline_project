import type { ArtifactWrites } from "../../artifacts/types/artifact-writes";
import type { Situation } from "../../sets";
import type { Task } from "../entities/task.entity";

/**
 * Cada tarefa e gravada por si, com o inicio e o fim que o usuario disse: no
 * passado, agora ou no futuro. As relacoes que saem da tarefa (artefatos,
 * subtarefas, bloqueios) sao gravadas com ela.
 */
export interface TaskRepository {
  /**
   * `artifacts`: os artefatos que nascem com a tarefa, gravados antes e na mesma transacao dela. Devolve a tarefa
   * gravada. Com `idempotencyKey`, reenviar a mesma chave do mesmo dono devolve a tarefa que ja existe e nao grava
   * nada: nem a tarefa, nem as etiquetas e os artefatos que viajavam com ela.
   */
  save(task: Task, artifacts?: ArtifactWrites): Promise<Task>;
  update(task: Task, actorUserId: string, expectedRevision: number, artifacts?: ArtifactWrites): Promise<void>;
  delete(taskId: string, actorUserId: string): Promise<void>;
  findById(taskId: string): Promise<Task | null>;
  /**
   * Grava a situacao do pedido de agente que terminou. Vale a ultima gravacao: nao confere revisao. `false` quando
   * a tarefa nao existe, e do outro usuario ou nao aceita situacao (a gravacao confere de novo, no mesmo comando).
   */
  setSituation(taskId: string, userId: string, situation: Situation): Promise<boolean>;
  /** As tarefas que existem e nao foram apagadas; ids ausentes ficam de fora, e a ordem nao e a dos ids. */
  findByIds(taskIds: readonly string[]): Promise<Task[]>;
}
