import { MAX_ACTIVE_SCHEDULED_TASKS } from "@repo/contracts";
import { TaskNotFoundError } from "@repo/domain";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import { ConflictError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class RunScheduledTaskUseCase {
  constructor(private readonly scheduled: Pick<ScheduledTaskStore, "startRun">) {}

  /**
   * "Executar agora": uma execucao da tarefa agendada, sem mexer no proximo horario. A que nao existe, a de outro usuario
   * e o id que nao e de tarefa agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<{ runId: string }> {
    const result = await this.scheduled.startRun(actor.userId, taskId, MAX_ACTIVE_SCHEDULED_TASKS, actor.admin === true);
    if (result.outcome === "not_found") throw new TaskNotFoundError(`Task not found: ${taskId}`);
    if (result.outcome === "open") throw new ConflictError("Já há uma execução em andamento.");
    return { runId: result.runId };
  }
}
