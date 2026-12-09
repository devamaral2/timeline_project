import {
  MAX_ACTIVE_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE, type AgentProfileName, type CreateScheduledTaskInput,
  type UpdateScheduledTaskInput,
} from "@repo/contracts";
import { createScheduledTaskInputSchema } from "@repo/contracts/schemas";
import { scheduleProblem } from "@repo/timeline";
import { ConflictError, ForbiddenError } from "../../common/http-errors";
import { Task } from "../../domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { InvalidInputError } from "../agent/errors/agent.errors";
import type { TurnRef } from "../requests/request-store";
import { requestClock } from "../tasks/request-clock";
import { nextRunAtAfter, originOf, type ScheduledTaskData, type ScheduledTasks } from "./scheduled-tasks";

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

/** Os perfis de agente que uma tarefa agendada pode apontar neste ambiente e para quem. */
export interface ScheduledAgents {
  /** Os perfis que rodam como passo, e so com os agentes pi ligados (com o Hermes no lugar, nenhum). */
  available: readonly AgentProfileName[];
  /** O perfil e desta pessoa? Os perfis do dono das integracoes (e-mail, WhatsApp) recusam as outras contas. */
  allows(agent: AgentProfileName, userId: string): boolean;
}

/** Sem agentes pi: nenhum perfil. */
export const NO_SCHEDULED_AGENTS: ScheduledAgents = { available: [], allows: () => true };

/**
 * O perfil escolhido tem de rodar neste ambiente e ser da pessoa que o escolhe: uma tarefa agendada com um perfil que nao
 * roda falharia a cada vez, e o de outra pessoa nem chega a rodar (`forbidden`), entao o servidor recusa ja na criacao.
 */
export function assertAgentAvailable(agent: AgentProfileName | undefined, agents: ScheduledAgents, userId: string): void {
  if (!agent) return;
  if (!agents.available.includes(agent)) throw new InvalidInputError(`O agente "${agent}" não está disponível neste ambiente.`);
  if (!agents.allows(agent, userId)) throw new ForbiddenError(`O agente "${agent}" é só do dono das integrações.`);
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
    /** Os perfis de agente que uma tarefa agendada pode apontar neste ambiente e para quem. */
    private readonly agents: ScheduledAgents = NO_SCHEDULED_AGENTS,
  ) {}

  /** `turn` e o turno do chat que pediu a tarefa: repetido, devolve a que ele ja criou; cancelado, nao cria. */
  async execute(input: unknown, actor: AuthenticatedUser, turn?: TurnRef): Promise<{ taskId: string }> {
    const { name, description, projectId, schedule, agent } = parseScheduledTaskInput(input);
    assertAgentAvailable(agent, this.agents, actor.userId);
    const now = this.clock();
    const problem = scheduleProblem(schedule, now);
    if (problem) throw new InvalidInputError(problem);

    const data: ScheduledTaskData = {
      schedule, ...(agent ? { agent } : {}), nextRunAt: nextRunAtAfter(schedule, now), ...(turn ? { createdFrom: originOf(turn) } : {}),
    };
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
    const taskId = await this.scheduled.create(task, MAX_ACTIVE_SCHEDULED_TASKS, turn);
    if (!taskId) throw scheduledLimitError();
    return { taskId };
  }
}
