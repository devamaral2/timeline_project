import { MAX_ACTIVE_SCHEDULED_TASKS } from "@repo/contracts";
import { scheduleProblem } from "@repo/timeline";
import { TaskNotFoundError } from "@repo/domain";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { nextRunAfter, scheduledLimitError } from "../../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class ActivateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTaskStore, "activate">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /**
   * A pessoa ativa a tarefa que um agente criou ou editou (ADR 0081): o teto de ativas vale aqui e o proximo instante conta
   * de agora. A que ja esta ativa fica como esta. A que nao existe, a de outro usuario e o id que nao e de tarefa agendada
   * respondem igual: nao encontrada. Quem so deixa a sessao chegar aqui e a rota.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<void> {
    const now = this.clock();
    const result = await this.scheduled.activate(actor.userId, taskId, MAX_ACTIVE_SCHEDULED_TASKS, (schedule) => {
      const problem = scheduleProblem(schedule, now);
      if (problem) throw new InvalidInputError(problem);
      return nextRunAfter(schedule, now);
    });
    if (result === "not_found") throw new TaskNotFoundError(`Task not found: ${taskId}`);
    if (result === "limit") throw scheduledLimitError();
    if (result === "no_next_run") throw new InvalidInputError("Agendamento incompleto ou inválido.");
  }
}
