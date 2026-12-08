import type { Schedule } from "@repo/contracts";
import { defaultSchedule, scheduleLabel } from "@repo/timeline";
import { z } from "zod";
import { ConflictError } from "../../common/http-errors";
import type { ProjectQuery } from "../../domain/ports";
import { AgentRunCancelledError, InvalidInputError } from "../agent/errors/agent.errors";
import { formatNow, TIME_ZONE } from "../agent/time";
import { describeProjects, describeRequest, type RequestAgentRunner } from "../requests/request-agent-runner";
import { askedAt, type PriorTurn, type RequestRecord, type RequestStore } from "../requests/request-store";
import { requestClock } from "../tasks/request-clock";
import type { CreateScheduledTaskUseCase } from "./create-scheduled-task.usecase";
import type { CreatedFromChat, ScheduledTasks } from "./scheduled-tasks";

/** Quantas trocas anteriores da conversa o agente de agendamento le. */
const HISTORY_TURNS = 5;

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

const said = z.string().trim().nullable().default(null);

/** O que o agente de agendamento devolve; `schedule.md` descreve o mesmo formato ao modelo. */
export const scheduleOutput = z.object({
  isSchedule: z.boolean().default(true),
  name: said,
  instruction: said,
  project: said,
  mode: z.enum(["once", "repeat", "cron"]).nullable().default(null),
  date: said,
  time: said,
  frequency: z.enum(["hourly", "daily", "weekly", "monthly"]).nullable().default(null),
  interval: z.number().int().nullable().default(null),
  weekdays: z.array(z.enum(WEEKDAYS)).nullable().default(null),
  monthDay: z.number().int().nullable().default(null),
  expression: said,
});

type Extracted = z.infer<typeof scheduleOutput>;

/** A resposta do turno. `awaitsReply`: o assistente perguntou algo, e a proxima mensagem da conversa e a resposta. */
export interface SchedulingReply {
  message: string;
  awaitsReply: boolean;
}

/** O que a rota por passos faz com o pedido de que a IA aja num horario (ADR 0036). */
export interface SchedulingActions {
  /**
   * A resposta do turno que ja criou a tarefa agendada e caiu antes de responder; `undefined` quando ele nao criou. E o
   * que a nova tentativa do job pergunta antes de qualquer outra coisa.
   */
  created(request: RequestRecord): Promise<SchedulingReply | undefined>;
  /** Cria a tarefa agendada que a mensagem pede, ou pergunta o que falta. `undefined`: a mensagem nao pede isso. */
  reply(request: RequestRecord, signal?: AbortSignal): Promise<SchedulingReply | undefined>;
}

const ask = (message: string): SchedulingReply => ({ message, awaitsReply: true });

/**
 * O que a pessoa ainda precisa dizer; `undefined` quando da para montar o agendamento. Quem decide que falta e o
 * servidor, e nada e preenchido no lugar dela. So a repeticao por hora dispensa o horario.
 */
function missing(extracted: Extracted): string | undefined {
  const { mode, time, date, frequency, weekdays, monthDay, expression } = extracted;
  if (!extracted.instruction) return "O que devo fazer nessa tarefa agendada?";
  if (mode === null) return "Quando devo fazer isso? Diga o horário e se é uma vez só ou se repete.";
  if (mode === "cron") return expression ? undefined : "De quanto em quanto tempo, e em que horários?";
  if (mode === "once") {
    if (!date && !time) return "Em que dia e a que horas devo fazer isso?";
    if (!date) return "Em que dia devo fazer isso?";
    return time ? undefined : "A que horas devo fazer isso?";
  }
  if (!frequency) return "De quanto em quanto tempo devo repetir?";
  if (frequency === "weekly" && !weekdays?.length) return "Em quais dias da semana?";
  if (frequency === "monthly" && monthDay === null) return "Em que dia do mês?";
  return time || frequency === "hourly" ? undefined : "A que horas devo fazer isso?";
}

/** O agendamento no fuso do app: o modelo nao escolhe fuso. O que nao vale no modo fica no padrao do formulario. */
function scheduleFrom(extracted: Extracted, now: Date): Schedule {
  const base = defaultSchedule(now, TIME_ZONE);
  const date = extracted.date || base.date;
  return {
    ...base,
    mode: extracted.mode ?? base.mode,
    date,
    // Sem horario so chega aqui a repeticao por hora (de hora cheia) e o cron, que nao o usa.
    time: extracted.time || "00:00",
    frequency: extracted.frequency ?? base.frequency,
    interval: extracted.interval ?? 1,
    weekdays: extracted.weekdays?.reduce((mask, day) => mask | (1 << WEEKDAYS.indexOf(day)), 0) || base.weekdays,
    monthDay: extracted.monthDay ?? base.monthDay,
    expression: extracted.expression || base.expression,
  };
}

const folded = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * A pessoa chamou o que quer pelo nome. O roteador fica em duvida quando a instrucao cria registros ("uma cron que cria
 * um compromisso"), entao esse pedido vai direto ao agente de agendamento, que ainda pode dizer que nao e para criar.
 */
export const namesScheduledTask = (text: string) => /\b(cron(s|jobs?)?|tarefas? agendadas?)\b/.test(folded(text));

/** O turno que pede a tarefa agendada: numa conversa, a mensagem; fora dela, o pedido. */
const originOf = (request: RequestRecord) => (request.turnId ? `${request.id}:${request.turnId}` : request.id);

/** A frase do servidor sobre a tarefa criada, tirada do que foi gravado. */
const confirmation = ({ name, schedule, nextRunAt }: CreatedFromChat): SchedulingReply => ({
  message: [
    `Criei a tarefa agendada “${name}”.`,
    "",
    `Regra: ${scheduleLabel(schedule)}`,
    ...(nextRunAt ? [`Próxima execução: ${formatNow(new Date(nextRunAt))}`] : []),
  ].join("\n"),
  awaitsReply: false,
});

function describe(request: RequestRecord, history: readonly PriorTurn[], projects: readonly string[]): string {
  return [
    ...(history.length > 0
      ? ["Conversa até aqui (do mais antigo para o mais novo; o pedido abaixo é a mensagem seguinte):",
        ...history.flatMap((turn) => [`Usuário: ${turn.prompt}`, `Assistente: ${turn.answer}`]), ""]
      : []),
    describeRequest(request.prompt, undefined, request.context),
    "",
    describeProjects(projects),
  ].join("\n");
}

/**
 * O agente de agendamento: uma chamada separa o que fazer do quando, e a criacao passa pelo mesmo caso de uso do
 * formulario, com as mesmas validacoes e o mesmo teto. A frase que responde e do servidor.
 */
export class ScheduleFromChat implements SchedulingActions {
  constructor(
    private readonly deps: {
      runner: RequestAgentRunner;
      store: Pick<RequestStore, "priorTurns">;
      projects: Pick<ProjectQuery, "list">;
      create: Pick<CreateScheduledTaskUseCase, "execute">;
      scheduled: Pick<ScheduledTasks, "createdFrom">;
      clock?: () => Date;
    },
  ) {}

  async created(request: RequestRecord): Promise<SchedulingReply | undefined> {
    const task = await this.deps.scheduled.createdFrom(request.userId, originOf(request));
    return task && confirmation(task);
  }

  async reply(request: RequestRecord, signal?: AbortSignal): Promise<SchedulingReply | undefined> {
    const [history, catalog] = await Promise.all([
      this.deps.store.priorTurns(request, HISTORY_TURNS),
      this.deps.projects.list(request.userId),
    ]);
    const { value } = await this.deps.runner.run({
      agent: "schedule", now: askedAt(request), schema: scheduleOutput, signal, model: request.model,
      user: describe(request, history, catalog.map((project) => project.name)),
    });
    if (!value.isSchedule) return undefined;

    const question = missing(value);
    if (question) return ask(question);

    const project = value.project ? catalog.find((item) => folded(item.name) === folded(value.project ?? "")) : undefined;
    if (value.project && !project) {
      return ask(`Não achei o projeto “${value.project}”. Os seus são: ${catalog.map((item) => item.name).join(", ")}. Em qual deles crio?`);
    }

    const now = (this.deps.clock ?? requestClock)();
    const schedule = scheduleFrom(value, now);
    const instruction = value.instruction ?? "";
    const name = (value.name || instruction).slice(0, 200);
    if (signal?.aborted) throw new AgentRunCancelledError();
    try {
      await this.deps.create.execute(
        { name, description: instruction, ...(project ? { projectId: project.id } : {}), schedule },
        { userId: request.userId },
        originOf(request),
      );
    } catch (error) {
      if (error instanceof InvalidInputError) return ask(`Não criei a tarefa agendada: ${error.message} Como devo agendar, então?`);
      // O teto de tarefas agendadas: nao ha o que perguntar.
      if (error instanceof ConflictError) return { message: error.message, awaitsReply: false };
      throw error;
    }
    const reply = await this.created(request);
    if (!reply) throw new Error("A tarefa agendada criada pelo chat nao foi achada");
    return reply;
  }
}
