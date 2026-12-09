import type { ScheduledTaskDto } from "@repo/contracts";
import { toTaskCardDto } from "../../api-core/dto/task.dto";
import { scheduleOf, type ScheduledTasks } from "../../api-core/scheduled-tasks/scheduled-tasks";
import { TaskNotFoundError } from "../../domain";
import type { TaskCardQuery } from "../../domain/ports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** Quantas execucoes o detalhe traz. */
const RUNS_SHOWN = 50;

export class GetScheduledTaskUseCase {
  constructor(
    private readonly cards: Pick<TaskCardQuery, "cardsOf">,
    private readonly scheduled: Pick<ScheduledTasks, "runsOf">,
  ) {}

  /**
   * A tarefa agendada, o agendamento, o proximo instante e o historico recente, numa resposta so. A que nao existe, a de
   * outro usuario e a tarefa que nao e agendada respondem igual: nao encontrada.
   */
  async execute(taskId: string, actor: AuthenticatedUser): Promise<ScheduledTaskDto> {
    const [card] = await this.cards.cardsOf([taskId]);
    const data = card && card.task.userId === actor.userId ? scheduleOf(card.task) : undefined;
    if (!card || !data) throw new TaskNotFoundError(`Task not found: ${taskId}`);
    const runs = await this.scheduled.runsOf(taskId, RUNS_SHOWN);
    return {
      ...toTaskCardDto(card),
      // O resto de `data` (a tentativa que espera, o turno que criou) e da API, nao do cliente.
      schedule: data.schedule,
      ...(data.agent ? { agent: data.agent } : {}),
      ...(data.nextRunAt ? { nextRunAt: data.nextRunAt } : {}),
      runs: runs.map((run) => ({
        id: run.id,
        status: run.status,
        attempt: run.attempt,
        startedAt: run.startedAt?.toISOString(),
        finishedAt: run.finishedAt?.toISOString(),
      })),
    };
  }
}
