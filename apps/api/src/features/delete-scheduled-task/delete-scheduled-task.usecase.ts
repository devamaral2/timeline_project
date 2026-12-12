import { TaskNotFoundError } from "@repo/domain";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class DeleteScheduledTaskUseCase {
  constructor(private readonly scheduled: Pick<ScheduledTaskStore, "remove">) {}

  /**
   * Exclui a tarefa agendada e as execucoes dela, e cancela a que estava aberta (o worker a ve parar). O que a IA ja criou
   * fica. A que nao existe, a de outro usuario e o id que nao e de tarefa agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<void> {
    if (!(await this.scheduled.remove(actor.userId, taskId))) throw new TaskNotFoundError(`Task not found: ${taskId}`);
  }
}
