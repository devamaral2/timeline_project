import type { AgentCapability, AnyAgentTool, JobFence } from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { MAX_ACTIVE_SCHEDULED_TASKS, MAX_PENDING_SCHEDULED_TASKS, type Schedule } from "@repo/contracts";
import { scheduleSchema } from "@repo/contracts/schemas";
import { TIME_ZONE } from "@repo/domain";
import { sanitize } from "@repo/sanitizer";
import { defaultSchedule, scheduleLabel, scheduleProblem } from "@repo/timeline";

/**
 * A ferramenta `create_scheduled_task` do chat (S26, ADR 0036): o assistente cria a tarefa agendada do usuario, que e um agente
 * com agendamento no `agents.db` (`agents` + `agent_schedules`). A que ela cria aguarda a ativacao da pessoa (ADR 0081). So o turno de conversa a monta (o perfil do agente geral do
 * chat e o modo modelo); a execucao agendada nao a recebe, e uma tarefa agendada nao cria outra por dentro.
 */

export const CREATE_SCHEDULED_TASK_TOOL = "create_scheduled_task";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const NAME_MAX = 200;
const INSTRUCTION_MAX = 4000;

export interface SchedulingCapabilityOptions {
  store: AgentsStore;
  /** O usuario da execucao: a tarefa e sempre dele, nunca um argumento da ferramenta. */
  userId: string;
  /** A execucao do turno e a posse do job: a tarefa so e gravada se o worker ainda tem o job e o cancelamento nao foi pedido. */
  runId: string;
  fence: JobFence;
  /** O projeto do turno: o padrao da tarefa criada. */
  projectId?: string;
  /** O projeto e do usuario? A ferramenta recusa com o texto, sem criar, o que nao e. */
  projectExists(userId: string, projectId: string): Promise<boolean>;
  /** O relogio do worker. */
  clock?: () => Date;
}

type Params = Record<string, unknown>;

const INSTRUCTION = [
  "# Tarefas agendadas",
  "When the user asks you to do something on their own at a time or on a routine (\"every weekday at 7, summarize my e-mails\"), create a scheduled task with `create_scheduled_task`. A scheduled task is you running an instruction later, by yourself; plain things the user has to do stay tasks.",
  "Never choose the time, the day or the repetition for the user: if they did not say it, ask first and create only after the answer.",
  `The user can have ${MAX_PENDING_SCHEDULED_TASKS} scheduled tasks waiting for activation and the runs must be at least 15 minutes apart; when the tool refuses, say why.`,
  "The task you create does not run until the user activates it. After it is created, tell the user the rule as the tool answered and that they need to activate it (the button \"Ativar\"). Never promise a run or say when the next one is.",
].join("\n");

function text(value: string, details: unknown = null) {
  return { content: [{ type: "text" as const, text: value }], details };
}

function stringOf(params: Params, key: string, max: number): string | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`The argument "${key}" must be a string`);
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (trimmed.length > max) throw new Error(`The argument "${key}" is longer than ${max} characters`);
  return trimmed;
}

function integerOf(params: Params, key: string): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`The argument "${key}" must be an integer`);
  return value;
}

/** O que a pessoa ainda precisa dizer; `undefined` quando da para montar o agendamento. Nada e preenchido no lugar dela. */
function missing(params: Params, mode: string | undefined): string | undefined {
  const date = stringOf(params, "date", 10);
  const time = stringOf(params, "time", 5);
  const frequency = stringOf(params, "frequency", 10);
  if (mode === undefined) return "mode is missing: ask the user when to run it and whether it runs once or repeats.";
  if (mode === "cron") return stringOf(params, "expression", 100) ? undefined : "expression is missing: ask how often and at which times.";
  if (mode === "once") {
    if (!date && !time) return "date and time are missing: ask which day and at what time.";
    if (!date) return "date is missing: ask which day.";
    return time ? undefined : "time is missing: ask at what time.";
  }
  if (!frequency) return "frequency is missing: ask how often it repeats.";
  const weekdays = params.weekdays;
  if (frequency === "weekly" && !(Array.isArray(weekdays) && weekdays.length > 0)) return "weekdays are missing: ask which days of the week.";
  if (frequency === "monthly" && integerOf(params, "monthDay") === undefined) return "monthDay is missing: ask which day of the month.";
  return time || frequency === "hourly" ? undefined : "time is missing: ask at what time.";
}

/** O agendamento no fuso do app (o modelo nao escolhe fuso); o que nao vale no modo fica no padrao do formulario. */
function scheduleFrom(params: Params, now: Date): Schedule {
  const base = defaultSchedule(now, TIME_ZONE);
  const weekdays = params.weekdays;
  let mask = 0;
  if (Array.isArray(weekdays)) {
    for (const day of weekdays) {
      const index = WEEKDAYS.indexOf(day as (typeof WEEKDAYS)[number]);
      if (index < 0) throw new Error(`The argument "weekdays" has an unknown day "${String(day)}": use ${WEEKDAYS.join(", ")}`);
      mask |= 1 << index;
    }
  }
  return {
    ...base,
    mode: (stringOf(params, "mode", 6) as Schedule["mode"] | undefined) ?? base.mode,
    date: stringOf(params, "date", 10) ?? base.date,
    time: stringOf(params, "time", 5) ?? "00:00",
    frequency: (stringOf(params, "frequency", 10) as Schedule["frequency"] | undefined) ?? base.frequency,
    interval: integerOf(params, "interval") ?? 1,
    weekdays: mask || base.weekdays,
    monthDay: integerOf(params, "monthDay") ?? base.monthDay,
    expression: stringOf(params, "expression", 100) ?? base.expression,
  };
}

/** A frase da tarefa criada, tirada do que foi gravado: a regra e, se ainda aguarda, que so roda depois de ativada. */
function confirmation(name: string, schedule: Schedule, awaitingActivation: boolean): string {
  return [
    `Scheduled task "${name}" created.`,
    `Rule: ${scheduleLabel(schedule)}`,
    ...(awaitingActivation ? ["It is waiting for the user to activate it: it does not run and has no next run until then."] : []),
  ].join("\n");
}

export function createSchedulingCapability(options: SchedulingCapabilityOptions): AgentCapability {
  const { store, userId, runId, fence } = options;
  const clock = options.clock ?? (() => new Date());

  const createScheduledTask: AnyAgentTool = {
    name: CREATE_SCHEDULED_TASK_TOOL,
    label: "Create scheduled task",
    description:
      "Creates a scheduled task: an instruction the assistant runs by itself later, once or on a routine. Never guess the time: ask the user first. mode `once` needs date (YYYY-MM-DD) and time (HH:mm); mode `repeat` needs frequency (hourly, daily, weekly, monthly) and time (not for hourly), plus weekdays for weekly and monthDay for monthly; mode `cron` needs a five-field expression (minute hour day month weekday). The task waits for the user to activate it before it ever runs. Runs must be at least 15 minutes apart and the user can have 20 scheduled tasks waiting for activation. Calling it again with the same tool call never creates a second task: the task that exists is returned.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "A short name for the task." },
        instruction: { type: "string", description: "What the assistant must do at each run, written as a request to itself." },
        projectId: { type: "string", description: "The project of the task. Omit to use the project of this conversation." },
        mode: { type: "string", enum: ["once", "repeat", "cron"] },
        date: { type: "string", description: "YYYY-MM-DD, in the user's time zone. The day of a one-off run." },
        time: { type: "string", description: "HH:mm, in the user's time zone." },
        frequency: { type: "string", enum: ["hourly", "daily", "weekly", "monthly"] },
        interval: { type: "integer", minimum: 1, description: "Every N hours, days, weeks or months. Default 1." },
        weekdays: { type: "array", items: { type: "string", enum: [...WEEKDAYS] } },
        monthDay: { type: "integer", minimum: 1, maximum: 31 },
        expression: { type: "string", description: "Five-field cron expression, for mode cron." },
      },
      required: ["name", "instruction", "mode"],
    },
    execute: async (toolCallId, params: Params) => {
      const name = stringOf(params, "name", NAME_MAX);
      if (!name) return text("The name is missing: give the scheduled task a short name.");
      const instruction = stringOf(params, "instruction", INSTRUCTION_MAX);
      if (!instruction) return text("The instruction is missing: what must the assistant do at each run?");
      // O nome entra no prompt de sistema e a instrucao vira o pedido de cada execucao: a tarefa que o carrega nao e gravada (#446).
      for (const [field, value] of [["name", name], ["instruction", instruction]] as const) {
        const verdict = sanitize(value);
        if (verdict.ok) continue;
        return text(
          verdict.reason === "too_long"
            ? `Nothing was created: the ${field} is too long.`
            : `Nothing was created: the ${field} carries a sensitive value (${verdict.kind}). Do not repeat it: tell the user the task was not created because it would store sensitive data, and offer to create it without the value.`,
        );
      }
      const mode = stringOf(params, "mode", 6);
      if (mode !== undefined && mode !== "once" && mode !== "repeat" && mode !== "cron") return text('The mode must be "once", "repeat" or "cron".');
      const gap = missing(params, mode);
      if (gap) return text(`Nothing was created. ${gap}`);

      const now = clock();
      const schedule = scheduleFrom(params, now);
      if (!scheduleSchema.safeParse(schedule).success) return text("Nothing was created: the schedule is incomplete or invalid.");
      const problem = scheduleProblem(schedule, now);
      if (problem) return text(`Nothing was created: ${problem}`);

      const projectId = stringOf(params, "projectId", 128) ?? options.projectId;
      if (projectId && !(await options.projectExists(userId, projectId))) return text("Nothing was created: that project was not found.");

      const created = await store.schedules.createLimited({
        userId,
        // Quem chama esta ferramenta e o modelo: a tarefa aguarda a ativacao, seja qual for o argumento (ADR 0081).
        author: "agent",
        agent: { name, config: { instruction } },
        projectId,
        schedule,
        nextRunAt: null,
        maxActive: MAX_ACTIVE_SCHEDULED_TASKS,
        maxPending: MAX_PENDING_SCHEDULED_TASKS,
        meta: { createdByRunId: runId },
        // A instrucao herda o que a execucao leu ate aqui (ADR 0082).
        origin: (await store.runs.originOf(runId, userId)) ?? "tool",
        // Repetir a chamada (o retry do turno, o worker que retoma) devolve a tarefa que ela ja criou, mesmo com o teto cheio.
        createdFrom: `${runId}:${toolCallId}`,
        guard: { runId, fence },
      });
      if (created.outcome === "limit" || created.outcome === "pending_limit") {
        return text(`Nothing was created: the user already has ${MAX_PENDING_SCHEDULED_TASKS} scheduled tasks waiting for activation, the maximum. Tell them to activate or delete one first.`);
      }
      const stored = scheduleSchema.safeParse(created.schedule.schedule).data ?? schedule;
      return text(confirmation(name, stored, !created.schedule.enabled), { taskId: created.schedule.agentId, replayed: created.outcome === "existing" });
    },
  };

  return { name: "scheduling", tools: [createScheduledTask], instruction: INSTRUCTION };
}
