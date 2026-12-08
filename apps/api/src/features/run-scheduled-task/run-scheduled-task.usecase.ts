import type { ScheduledTasks } from "../../api-core/scheduled-tasks/scheduled-tasks";
import { ConflictError } from "../../common/http-errors";
import { TaskNotFoundError } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class RunScheduledTaskUseCase {
  constructor(private readonly scheduled: Pick<ScheduledTasks, "startRun">) {}

  /**
   * "Executar agora": uma execucao da tarefa agendada, sem mexer no proximo horario. A que nao existe, a de outro usuario
   * e a tarefa que nao e agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<{ runId: string }> {
    const result = await this.scheduled.startRun(taskId, actor.userId);
    if (result.outcome === "not_found") throw new TaskNotFoundError(`Task not found: ${taskId}`);
    if (result.outcome === "open") throw new ConflictError("Já há uma execução em andamento.");
    return { runId: result.runId };
  }
}
