import { SCHEDULED_LIMIT_CODE, type CreateScheduledTaskInput } from "@repo/contracts";
import { createScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { scheduleProblem } from "@repo/timeline";
import { ConflictError } from "../../common/http-errors";
import { Task } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { InvalidInputError } from "../agent/errors/agent.errors";
import { requestClock } from "../tasks/request-clock";
import { nextRunAtAfter, type ScheduledTaskData, type ScheduledTasks } from "./scheduled-tasks";

export const MAX_ACTIVE_SCHEDULED_TASKS = 20;

/** O que responder quando a forma da entrada nao vale, pelo campo que falhou. */
const INPUT_MESSAGES: Record<string, string> = {
  name: "Dê um nome à tarefa agendada.",
  description: "Escreva a instrução para a IA, com até 4000 caracteres.",
  schedule: "Agendamento incompleto ou inválido.",
};

/** A forma da entrada de criar e de editar, com a mensagem do campo que falhou. O horario quem confere e quem chama. */
export function parseScheduledTaskInput(input: unknown): CreateScheduledTaskInput {
  const parsed = createScheduledTaskInputSchema.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0]);
    throw new InvalidInputError(INPUT_MESSAGES[field] ?? "Pedido de tarefa agendada inválido.");
  }
  return parsed.data;
}

/** A recusa de quem passaria do teto de tarefas agendadas ativas. */
export function scheduledLimitError(): ConflictError {
  return new ConflictError(
    `Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas, o máximo permitido.`,
    { code: SCHEDULED_LIMIT_CODE },
  );
}

/**
 * Cria a tarefa agendada do usuario, aguardando a primeira execucao. E o unico lugar das validacoes e do teto: quem
 * criar por outro caminho passa por aqui. A edicao usa as mesmas (`parseScheduledTaskInput`, `scheduledLimitError`).
 */
export class CreateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTasks, "create">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** `createdFrom` e o turno do chat que pediu a tarefa: repetido, devolve a que ele ja criou. */
  async execute(input: unknown, actor: AuthenticatedUser, createdFrom?: string): Promise<{ taskId: string }> {
    const { name, description, projectId, schedule } = parseScheduledTaskInput(input);
    const now = this.clock();
    const problem = scheduleProblem(schedule, now);
    if (problem) throw new InvalidInputError(problem);

    const data: ScheduledTaskData = { schedule, nextRunAt: nextRunAtAfter(schedule, now), ...(createdFrom ? { createdFrom } : {}) };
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
      // A data do registro e a do envio; o relogio do agendamento (`clock`) so conta horarios.
      now: requestClock(),
    });
    const taskId = await this.scheduled.create(task, MAX_ACTIVE_SCHEDULED_TASKS);
    if (!taskId) throw scheduledLimitError();
    return { taskId };
  }
}
