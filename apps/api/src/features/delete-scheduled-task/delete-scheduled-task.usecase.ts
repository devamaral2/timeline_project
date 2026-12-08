import type { ScheduledTasks } from "../../api-core/scheduled-tasks/scheduled-tasks";
import { TaskNotFoundError } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { JobsService } from "../../infrastructure/jobs/jobs.service";

export class DeleteScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTasks, "remove">,
    private readonly jobs: Pick<JobsService, "cancelOfTasks">,
  ) {}

  /**
   * Exclui a tarefa agendada e as execucoes dela, e para os jobs da que estava aberta. O que a IA ja criou fica. A que
   * nao existe, a de outro usuario e a tarefa que nao e agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<void> {
    const toStop = await this.scheduled.remove(taskId, actor.userId);
    if (!toStop) throw new TaskNotFoundError(`Task not found: ${taskId}`);
    await this.jobs.cancelOfTasks(toStop, actor.userId);
  }
}
