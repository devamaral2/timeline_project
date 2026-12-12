import {
  MAX_ACTIVE_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE, type CreateScheduledTaskInput, type Schedule, type UpdateScheduledTaskInput,
} from "@repo/contracts";
import { createScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { nextRuns, scheduleProblem } from "@repo/timeline";
import { ConflictError } from "../../common/http-errors";
import { type ProjectQuery, ProjectNotFoundError } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { InvalidInputError } from "../agent/errors/agent.errors";
import type { TurnRef } from "../requests/request-store";
import type { ScheduledTaskStore } from "./scheduled-task-store";
import { originOf } from "./scheduled-tasks";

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

const scheduleOnlySchema = createScheduledTaskInputSchema.pick({ schedule: true });

/** A forma da edicao: a da criacao ou um corpo so com o agendamento. */
export function parseScheduledTaskUpdate(input: unknown): UpdateScheduledTaskInput {
  const keys = typeof input === "object" && input !== null ? Object.keys(input) : [];
  if (keys.length !== 1 || keys[0] !== "schedule") return parseScheduledTaskInput(input);
  const parsed = scheduleOnlySchema.safeParse(input);
  if (!parsed.success) throw new InvalidInputError(INPUT_MESSAGES.schedule as string);
  return parsed.data;
}

/** A recusa de quem passaria do teto de tarefas agendadas ativas. */
export function scheduledLimitError(): ConflictError {
  return new ConflictError(
    `Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas, o máximo permitido.`,
    { code: SCHEDULED_LIMIT_CODE },
  );
}

/** Confere que o turno do chat que pede a tarefa ainda esta aberto: o cancelado nao cria nada (`AgentRunCancelledError`). */
export interface TurnGuard {
  assertOpen(turn: TurnRef): Promise<void>;
}

/** O proximo instante do agendamento depois de `now`, ou `null` quando nao ha mais vez nenhuma. */
export function nextRunAfter(schedule: Schedule, now: Date): Date | null {
  return nextRuns(schedule, now, 1)[0] ?? null;
}

/** O projeto escolhido tem de ser do usuario (sem ele, a tarefa vai para o pessoal); o que nao e dele nao existe para ele. */
export async function assertOwnProject(projects: Pick<ProjectQuery, "list">, userId: string, projectId: string | undefined): Promise<void> {
  if (projectId === undefined) return;
  if (!(await projects.list(userId)).some((project) => project.id === projectId)) throw new ProjectNotFoundError();
}

/**
 * Cria a tarefa agendada do usuario, aguardando a primeira execucao. E o unico lugar das validacoes e do teto: quem
 * criar por outro caminho passa por aqui. A edicao usa as mesmas (`parseScheduledTaskInput`, `scheduledLimitError`). O
 * chat do worker tem a mesma regra na ferramenta `create_scheduled_task`, sobre o mesmo store.
 */
export class CreateScheduledTaskUseCase {
  constructor(
    private readonly scheduled: Pick<ScheduledTaskStore, "create">,
    private readonly projects: Pick<ProjectQuery, "list">,
    private readonly clock: () => Date = () => new Date(),
    private readonly turns?: TurnGuard,
  ) {}

  /** `turn` e o turno do chat (do pipeline antigo) que pediu a tarefa: repetido, devolve a que ele ja criou; cancelado, nao cria. */
  async execute(input: unknown, actor: AuthenticatedUser, turn?: TurnRef): Promise<{ taskId: string }> {
    const { name, description, projectId, schedule } = parseScheduledTaskInput(input);
    const now = this.clock();
    const problem = scheduleProblem(schedule, now);
    if (problem) throw new InvalidInputError(problem);
    await assertOwnProject(this.projects, actor.userId, projectId);
    if (turn) await this.turns?.assertOpen(turn);

    const result = await this.scheduled.create({
      userId: actor.userId,
      name,
      instruction: description,
      projectId,
      schedule,
      nextRunAt: nextRunAfter(schedule, now),
      ...(turn ? { createdFrom: originOf(turn) } : {}),
    }, MAX_ACTIVE_SCHEDULED_TASKS);
    if (result.outcome === "limit") throw scheduledLimitError();
    return { taskId: result.taskId };
  }
}
