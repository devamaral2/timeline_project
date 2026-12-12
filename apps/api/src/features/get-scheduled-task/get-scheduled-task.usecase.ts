import type { ScheduledTaskDto } from "@repo/contracts";
import { TaskNotFoundError } from "@repo/domain";
import { toScheduledTaskDto } from "../../api-core/scheduled-tasks/scheduled-task.dto";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ScheduledProjects } from "../list-scheduled-tasks/scheduled-projects";

/** Quantas execucoes o detalhe traz. */
export const RUNS_SHOWN = 50;

export class GetScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTaskStore, "get" | "runsOf">,
    private readonly projects: ScheduledProjects,
  ) {}

  /**
   * A tarefa agendada, o agendamento, o proximo instante e o historico recente, numa resposta so. A que nao existe, a de
   * outro usuario e o id que nao e de tarefa agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<ScheduledTaskDto> {
    const task = await this.scheduled.get(actor.userId, taskId);
    if (!task) throw new TaskNotFoundError(`Task not found: ${taskId}`);
    const [runs, project] = await Promise.all([this.scheduled.runsOf(actor.userId, taskId, RUNS_SHOWN), this.projects.of(actor.userId, task.projectId)]);
    return toScheduledTaskDto(task, project, runs);
  }
}
