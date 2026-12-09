import { MAX_ACTIVE_SCHEDULED_TASKS, type AgentProfileName } from "@repo/contracts";
import { assertAgentAvailable, parseScheduledTaskUpdate, scheduledLimitError } from "../../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { ScheduledTasks } from "../../api-core/scheduled-tasks/scheduled-tasks";
import { TaskNotFoundError } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

export class UpdateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTasks, "update">,
    private readonly clock: () => Date = () => new Date(),
    /** Os perfis de agente que uma tarefa agendada pode apontar neste ambiente. */
    private readonly agents: readonly AgentProfileName[] = [],
  ) {}

  /**
   * Edita nome, instrucao, projeto e agendamento, ou so o agendamento, com as validacoes e o teto da criacao. A que nao
   * existe, a de outro usuario e a tarefa que nao e agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, input: unknown, actor: AuthenticatedUser): Promise<void> {
    const parsed = parseScheduledTaskUpdate(input);
    if ("agent" in parsed) assertAgentAvailable(parsed.agent, this.agents);
    const edit = { ...parsed, now: this.clock() };
    const result = await this.scheduled.update(taskId, actor.userId, edit, MAX_ACTIVE_SCHEDULED_TASKS);
    if (result === "not_found") throw new TaskNotFoundError(`Task not found: ${taskId}`);
    if (result === "limit") throw scheduledLimitError();
  }
}
