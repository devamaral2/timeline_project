import type { AgentTaskStatus, TaskCardDto } from "@repo/contracts";
import { shortDate } from "@repo/timeline";
import { agentStatusNames } from "@/components/tasks/agent-status-names";

/**
 * A tarefa agendada (`cron`) e as suas execuções, que são subtarefas dela. Funções puras, sem rede.
 *
 * Prévia: o contrato ainda não traz o agendamento. `Schedule` existe só no web, até a API ter onde guardá-lo.
 */

type CronCard = Pick<TaskCardDto, "kind" | "parentTaskId">;

/** A tarefa que guarda o agendamento: `cron` sem tarefa principal. */
export function isScheduledTask(card: CronCard): boolean {
  return card.kind === "cron" && !card.parentTaskId;
}

/** Uma execução: `cron` que é subtarefa da agendada. */
export function isScheduledRun(card: CronCard): boolean {
  return card.kind === "cron" && Boolean(card.parentTaskId);
}

/** Os três estados da tarefa agendada, sobre os status de agente que o banco já aceita. */
export function scheduledTaskStatusName(status: AgentTaskStatus): string {
  if (status === "preparing") return "Aguardando execução";
  if (status === "queued" || status === "waiting") return "Aguardando próxima execução";
  if (status === "starting" || status === "running") return "Em execução";
  return agentStatusNames[status];
}

/** O nome do status de uma execução. Terminada, é "Concluída" ou o nome de agente ("Falhou"). */
export function scheduledRunStatusName(status: AgentTaskStatus): string {
  if (status === "preparing" || status === "queued") return "Aguardando execução";
  if (status === "starting" || status === "running") return "Em execução";
  if (status === "completed") return "Concluída";
  return agentStatusNames[status];
}

/** A execução ainda não terminou. */
export function isOpenRun(status: AgentTaskStatus): boolean {
  return status === "preparing" || status === "queued" || status === "starting" || status === "running";
}

export type ScheduleMode = "once" | "repeat" | "cron";
export type ScheduleFrequency = "hourly" | "daily" | "weekly" | "monthly";

export interface Schedule {
  mode: ScheduleMode;
  /** `YYYY-MM-DD`: o dia da execução única, ou desde quando a repetição conta. */
  date: string;
  /** `HH:MM`. Na repetição por hora, dá o minuto e a primeira hora do dia. */
  time: string;
  frequency: ScheduleFrequency;
  interval: number;
  /** Bit 0 = domingo, como o `byWeekday` da recorrência. */
  weekdays: number;
  monthDay: number;
  /** Expressão cron de cinco campos: minuto, hora, dia, mês e dia da semana. */
  expression: string;
}

const WEEKDAY_NAMES = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WORKDAYS = 0b0111110;
/** Quatro anos e pouco: cobre até uma expressão que só cai em 29 de fevereiro. */
const SEARCH_DAYS = 1500;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function defaultSchedule(today: Date): Schedule {
  return {
    mode: "repeat",
    date: dateKey(today),
    time: "07:00",
    frequency: "daily",
    interval: 1,
    weekdays: WORKDAYS,
    monthDay: today.getDate(),
    expression: "0 7 * * 1-5",
  };
}

interface CronFields {
  minutes: number[];
  hours: number[];
  days: number[];
  months: number[];
  weekdays: number[];
  anyDay: boolean;
  anyWeekday: boolean;
}

/** Um campo cron: `*`, número, intervalo `a-b`, passo `/n` e listas com vírgula. `null` quando não vale. */
function cronField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const match = /^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!match) return null;
    const [, star, first, last, step] = match;
    const from = star ? min : Number(first);
    // "5/10" vai de 5 até o fim do campo; "5" é só o 5.
    const to = star ? max : last !== undefined ? Number(last) : step !== undefined ? max : from;
    const every = step === undefined ? 1 : Number(step);
    if (from < min || to > max || from > to || every < 1) return null;
    for (let value = from; value <= to; value += every) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}

function parseCron(expression: string): CronFields | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, day, month, weekday] = fields as [string, string, string, string, string];
  const minutes = cronField(minute, 0, 59);
  const hours = cronField(hour, 0, 23);
  const days = cronField(day, 1, 31);
  const months = cronField(month, 1, 12);
  const weekdays = cronField(weekday, 0, 7);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return {
    minutes,
    hours,
    days,
    months,
    // 0 e 7 são domingo.
    weekdays: weekdays.map((value) => value % 7),
    anyDay: day.startsWith("*"),
    anyWeekday: weekday.startsWith("*"),
  };
}

export function scheduleError(schedule: Schedule): string | null {
  if (schedule.mode === "cron") {
    return parseCron(schedule.expression) ? null : "Use cinco campos: minuto, hora, dia, mês e dia da semana.";
  }
  if (!/^\d{2}:\d{2}$/.test(schedule.time)) return "Informe a hora.";
  if (!schedule.date) return "Informe a data.";
  if (schedule.mode === "once") return null;
  if (!Number.isInteger(schedule.interval) || schedule.interval < 1) return "O intervalo começa em 1.";
  if (schedule.frequency === "hourly" && schedule.interval > 23) return "Use até 23 horas.";
  if (schedule.frequency === "weekly" && schedule.weekdays === 0) return "Escolha um dia da semana.";
  if (schedule.frequency === "monthly" && (schedule.monthDay < 1 || schedule.monthDay > 31)) return "O dia vai de 1 a 31.";
  return null;
}

export function scheduleLabel(schedule: Schedule): string {
  const { mode, frequency, interval, time } = schedule;
  if (mode === "cron") return `cron ${schedule.expression.trim()}`;
  if (mode === "once") return `Uma vez, ${shortDate(schedule.date).toLowerCase()} · ${time}`;
  if (frequency === "hourly") return interval === 1 ? "A cada hora" : `A cada ${interval} horas`;
  if (frequency === "daily") return interval === 1 ? `Todo dia · ${time}` : `A cada ${interval} dias · ${time}`;
  if (frequency === "monthly") {
    const every = interval === 1 ? "cada mês" : `cada ${interval} meses`;
    return `Dia ${schedule.monthDay} de ${every} · ${time}`;
  }
  const days = schedule.weekdays === WORKDAYS
    ? "Dias úteis"
    : WEEKDAY_NAMES.filter((_, bit) => (schedule.weekdays & (1 << bit)) !== 0).join(", ");
  const label = interval === 1 ? days : `A cada ${interval} semanas, ${days.toLowerCase()}`;
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} · ${time}`;
}

/** Dias inteiros entre duas datas, sem tropeçar no horário de verão. */
function daysBetween(from: Date, to: Date): number {
  const utc = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

function dayMatches(schedule: Schedule, cron: CronFields | null, day: Date): boolean {
  if (cron) {
    if (!cron.months.includes(day.getMonth() + 1)) return false;
    const inDays = cron.days.includes(day.getDate());
    const inWeekdays = cron.weekdays.includes(day.getDay());
    // A regra do cron: com os dois campos restritos, basta um deles.
    return !cron.anyDay && !cron.anyWeekday ? inDays || inWeekdays : inDays && inWeekdays;
  }
  if (schedule.mode === "once") return dateKey(day) === schedule.date;
  const anchor = new Date(`${schedule.date}T00:00:00`);
  const elapsed = daysBetween(anchor, day);
  if (elapsed < 0) return false;
  if (schedule.frequency === "hourly") return true;
  if (schedule.frequency === "daily") return elapsed % schedule.interval === 0;
  if (schedule.frequency === "weekly") {
    const weeks = Math.floor((elapsed + anchor.getDay()) / 7);
    return (schedule.weekdays & (1 << day.getDay())) !== 0 && weeks % schedule.interval === 0;
  }
  const months = (day.getFullYear() - anchor.getFullYear()) * 12 + day.getMonth() - anchor.getMonth();
  return day.getDate() === schedule.monthDay && months % schedule.interval === 0;
}

function timesOfDay(schedule: Schedule, cron: CronFields | null): [number, number][] {
  if (cron) return cron.hours.flatMap((hour) => cron.minutes.map((minute): [number, number] => [hour, minute]));
  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number);
  if (schedule.mode !== "repeat" || schedule.frequency !== "hourly") return [[hour, minute]];
  const times: [number, number][] = [];
  for (let next = hour % schedule.interval; next < 24; next += schedule.interval) times.push([next, minute]);
  return times;
}

/** As próximas execuções depois de `from`, no fuso do navegador. Vazio quando o agendamento não vale ou já passou. */
export function nextRuns(schedule: Schedule, from: Date, count: number): Date[] {
  if (scheduleError(schedule)) return [];
  const cron = schedule.mode === "cron" ? parseCron(schedule.expression) : null;
  const times = timesOfDay(schedule, cron);
  const runs: Date[] = [];
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
    if (!dayMatches(schedule, cron, day)) continue;
    for (const [hour, minute] of times) {
      const moment = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
      if (moment > from) runs.push(moment);
      if (runs.length === count) return runs;
    }
  }
  return runs;
}
