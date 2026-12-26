import { MAX_ACTIVE_SCHEDULED_TASKS } from "@repo/contracts";
import { type ProjectQuery, TaskNotFoundError } from "@repo/domain";
import { assertOwnProject, authorOf, nextRunAfter, parseScheduledTaskUpdate, scheduledLimitError } from "../../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { ScheduledTaskStore } from "../../api-core/scheduled-tasks/scheduled-task-store";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { type AuthenticatedUser, writerOrigin } from "../../http/request-identity/authenticated-user";
import { sameSchedule, scheduleProblem } from "@repo/timeline";

export class UpdateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTaskStore, "get" | "edit">,
    private readonly projects: Pick<ProjectQuery, "list">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /**
   * Edita nome, instrucao, projeto e agendamento, ou so o agendamento, com as validacoes e o teto da criacao. So um
   * agendamento diferente do gravado e validado e conta o proximo instante de novo (ADR 0036). A que nao existe, a de outro
   * usuario e o id que nao e de tarefa agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, input: unknown, actor: AuthenticatedUser): Promise<void> {
    const update = parseScheduledTaskUpdate(input);
    if ("name" in update) refuseSensitiveData(update.name, update.description);
    const now = this.clock();
    const current = await this.scheduled.get(actor.userId, taskId);
    if (!current) throw new TaskNotFoundError(`Task not found: ${taskId}`);

    let reschedule: { schedule: typeof update.schedule; nextRunAt: Date | null } | undefined;
    if (!sameSchedule(current.schedule, update.schedule)) {
      const problem = scheduleProblem(update.schedule, now);
      if (problem) throw new InvalidInputError(problem);
      reschedule = { schedule: update.schedule, nextRunAt: nextRunAfter(update.schedule, now) };
    }
    let fields: { name: string; instruction: string; projectId: string | null } | undefined;
    if ("name" in update) {
      await assertOwnProject(this.projects, actor.userId, update.projectId);
      fields = { name: update.name, instruction: update.description, projectId: update.projectId ?? null };
    }

    const result = await this.scheduled.edit(actor.userId, taskId, { author: authorOf(actor), origin: writerOrigin(actor), fields, reschedule }, MAX_ACTIVE_SCHEDULED_TASKS);
    if (result === "not_found") throw new TaskNotFoundError(`Task not found: ${taskId}`);
    if (result === "limit") throw scheduledLimitError();
  }
}
