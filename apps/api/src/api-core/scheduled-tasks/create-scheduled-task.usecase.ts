import { createScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { nextRuns, scheduleProblem } from "@repo/timeline";
import { ConflictError } from "../../common/http-errors";
import { Task } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { InvalidInputError } from "../agent/errors/agent.errors";
import type { ScheduledTaskData, ScheduledTasks } from "./scheduled-tasks";

export const MAX_ACTIVE_SCHEDULED_TASKS = 20;

/** O que responder quando a forma da entrada nao vale, pelo campo que falhou. */
const INPUT_MESSAGES: Record<string, string> = {
  name: "Dê um nome à tarefa agendada.",
  description: "Escreva a instrução para a IA, com até 4000 caracteres.",
  schedule: "Agendamento incompleto ou inválido.",
};

/**
 * Cria a tarefa agendada do usuario, aguardando a primeira execucao. E o unico lugar das validacoes e do teto: quem
 * criar por outro caminho passa por aqui.
 */
export class CreateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTasks, "create">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(input: unknown, actor: AuthenticatedUser): Promise<{ taskId: string }> {
    const parsed = createScheduledTaskInputSchema.safeParse(input);
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0]);
      throw new InvalidInputError(INPUT_MESSAGES[field] ?? "Pedido de tarefa agendada inválido.");
    }
    const { name, description, projectId, schedule } = parsed.data;
    const now = this.clock();
    const problem = scheduleProblem(schedule, now);
    if (problem) throw new InvalidInputError(problem);

    const data: ScheduledTaskData = { schedule, nextRunAt: nextRuns(schedule, now, 1)[0]?.toISOString() };
    const task = Task.create({
      userId: actor.userId,
      actor: "agent",
      kind: "cron",
      status: "preparing",
      name,
      description,
      projectId,
      notifyOffsetsMinutes: [],
      data: { ...data },
      now,
    });
    if (!(await this.scheduled.create(task, MAX_ACTIVE_SCHEDULED_TASKS))) {
      throw new ConflictError(`Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas, o máximo permitido.`);
    }
    return { taskId: task.id };
  }
}
