import type { ScheduledTaskDto } from "@repo/contracts";
import { toScheduledTaskDto } from "../../api-core/scheduled-tasks/scheduled-task.dto";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ScheduledProjects } from "./scheduled-projects";

/** Quantas execucoes recentes cada tarefa da lista traz. */
const RUNS_PER_TASK = 5;

export class ListScheduledTasksUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTaskStore, "list" | "runsOf">,
    private readonly projects: ScheduledProjects,
  ) {}

  /** As tarefas agendadas do usuario, da mais nova para a mais antiga, cada uma com as execucoes mais recentes. */
  async execute(actor: AuthenticatedUser): Promise<ScheduledTaskDto[]> {
    const tasks = await this.scheduled.list(actor.userId);
    return Promise.all(tasks.map(async (task) => toScheduledTaskDto(
      task,
      await this.projects.of(actor.userId, task.projectId),
      await this.scheduled.runsOf(actor.userId, task.id, RUNS_PER_TASK),
    )));
  }
}
