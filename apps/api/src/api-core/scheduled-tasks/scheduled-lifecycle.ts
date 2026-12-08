import type { LogSink } from "../../common/logger";
import type { ScheduledTasks } from "./scheduled-tasks";

/** De quanto em quanto tempo a API confere as tarefas vencidas; o combinado e ao menos uma vez por minuto (ADR 0036). */
export const SCHEDULE_SWEEP_INTERVAL_MS = 30_000;

/** Dispara as tarefas agendadas cujo horario chegou. A que falha e avisada e nao segura as outras. */
export class RunDueScheduledTasksUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTasks, "dueTasks" | "startDueRun">,
    private readonly logger: LogSink,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<void> {
    const now = this.clock();
    for (const { id, userId } of await this.scheduled.dueTasks(now)) {
      try {
        await this.scheduled.startDueRun(id, userId, now);
      } catch (error) {
        // O horario continua vencido: a proxima varredura tenta de novo.
        this.logger.warn(`Scheduled task ${id} did not start: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
