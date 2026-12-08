import type { Schedule } from "@repo/contracts";
import { dayKeyOf, shiftDayKey, shortDate } from "./format-date";
import { weekdayIndexOf } from "./week";

/**
 * A regra do agendamento da tarefa agendada (ADR 0036): o que falta preencher, a frase que a descreve e os proximos
 * instantes. Dia e hora sao de relogio no fuso do agendamento; o resultado sao instantes. Funcoes puras, sem rede.
 */

const WEEKDAY_NAMES = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WORKDAYS = 0b0111110;
const EVERY_WEEKDAY = 0b1111111;
/** Quatro anos e pouco: mais que o maior intervalo da execucao por hora, por dia e por semana. */
const SEARCH_DAYS = 1500;
/**
 * A repeticao mensal e a expressao podem passar muitos anos sem um dia que case (29 ou 31 em meses que nao os tem, 29 de
 * fevereiro): quarenta cobrem o pior caso, e os meses que nao podem casar sao pulados.
 */
const MONTHS_SEARCH_DAYS = 40 * 366;
const DAY_MS = 24 * 60 * 60 * 1000;
/** O menor intervalo entre duas execucoes. */
const MIN_GAP_MINUTES = 15;
const MAX_INTERVAL = { hourly: [23, "horas"], daily: [365, "dias"], weekly: [52, "semanas"], monthly: [36, "meses"] } as const;

export function defaultSchedule(now: Date, timeZone: string): Schedule {
  const today = dayKeyOf(now, timeZone);
  return {
    mode: "repeat",
    date: today,
    time: "07:00",
    frequency: "daily",
    interval: 1,
    weekdays: WORKDAYS,
    monthDay: Number(today.slice(8)),
    expression: "0 7 * * 1-5",
    timeZone,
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

/** Um campo cron: `*`, numero, intervalo `a-b`, passo `/n` e listas com virgula. `null` quando nao vale. */
function cronField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const match = /^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!match) return null;
    const [, star, first, last, step] = match;
    const from = star ? min : Number(first);
    // "5/10" vai de 5 ate o fim do campo; "5" e so o 5.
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
    // 0 e 7 sao domingo.
    weekdays: weekdays.map((value) => value % 7),
    anyDay: day.startsWith("*"),
    anyWeekday: weekday.startsWith("*"),
  };
}

function isTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD` de um dia que existe no calendario (30 de fevereiro nao existe). */
function isDayKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && shiftDayKey(value, 0) === value;
}

/** O que impede o agendamento de valer, na frase que a tela mostra; `null` quando vale. */
export function scheduleError(schedule: Schedule): string | null {
  if (!isTimeZone(schedule.timeZone)) return "Fuso horário inválido.";
  if (schedule.mode === "cron") {
    return parseCron(schedule.expression) ? null : "Use cinco campos: minuto, hora, dia, mês e dia da semana.";
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) return "Informe a hora.";
  if (!isDayKey(schedule.date)) return "Informe a data.";
  if (schedule.mode === "once") return null;
  if (!Number.isInteger(schedule.interval) || schedule.interval < 1) return "O intervalo começa em 1.";
  // Com estes tetos a vez seguinte cabe no alcance da busca (`SEARCH_DAYS`, `MONTHS_SEARCH_DAYS`).
  const [most, unit] = MAX_INTERVAL[schedule.frequency];
  if (schedule.interval > most) return `Use até ${most} ${unit}.`;
  if (schedule.frequency === "weekly" && (schedule.weekdays & EVERY_WEEKDAY) === 0) return "Escolha um dia da semana.";
  if (schedule.frequency === "monthly" && !(Number.isInteger(schedule.monthDay) && schedule.monthDay >= 1 && schedule.monthDay <= 31)) {
    return "O dia vai de 1 a 31.";
  }
  return null;
}

/** A regra em uma linha: "Todo dia · 07:00", "Dias úteis · 07:00", "cron 0 7 * * 1-5". */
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

function dayNumberOf(dayKey: string): number {
  return Math.round(Date.parse(dayKey) / DAY_MS);
}

function monthNumberOf(dayKey: string): number {
  return Number(dayKey.slice(0, 4)) * 12 + Number(dayKey.slice(5, 7)) - 1;
}

function dayMatches(schedule: Schedule, cron: CronFields | null, dayKey: string): boolean {
  const dayOfMonth = Number(dayKey.slice(8));
  const weekday = weekdayIndexOf(dayKey);
  if (cron) {
    if (!cron.months.includes(Number(dayKey.slice(5, 7)))) return false;
    const inDays = cron.days.includes(dayOfMonth);
    const inWeekdays = cron.weekdays.includes(weekday);
    // A regra do cron: com os dois campos restritos, basta um deles.
    return !cron.anyDay && !cron.anyWeekday ? inDays || inWeekdays : inDays && inWeekdays;
  }
  if (schedule.mode === "once") return dayKey === schedule.date;
  const elapsed = dayNumberOf(dayKey) - dayNumberOf(schedule.date);
  if (elapsed < 0) return false;
  // Com intervalo de ate 23 horas, todo dia a partir da data tem ao menos uma vez (`timesOfDay`).
  if (schedule.frequency === "hourly") return true;
  if (schedule.frequency === "daily") return elapsed % schedule.interval === 0;
  if (schedule.frequency === "weekly") {
    // As semanas contam de domingo a sabado, a partir da semana da data.
    const weeks = Math.floor((elapsed + weekdayIndexOf(schedule.date)) / 7);
    return (schedule.weekdays & (1 << weekday)) !== 0 && weeks % schedule.interval === 0;
  }
  return dayOfMonth === schedule.monthDay && (monthNumberOf(dayKey) - monthNumberOf(schedule.date)) % schedule.interval === 0;
}

/** Se algum dia do mes de `dayKey` pode casar, na expressao ou na repeticao mensal. */
function monthMatches(schedule: Schedule, cron: CronFields | null, dayKey: string): boolean {
  if (cron) return cron.months.includes(Number(dayKey.slice(5, 7)));
  return (monthNumberOf(dayKey) - monthNumberOf(schedule.date)) % schedule.interval === 0;
}

/** O dia 28 mais quatro cai sempre no mes seguinte. */
const firstOfNextMonth = (dayKey: string) => `${shiftDayKey(`${dayKey.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;

const clock = (hour: number, minute: number) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

/** As horas de relogio (`HH:MM`) da expressao, as mesmas em qualquer dia que casa. */
function cronTimes(cron: CronFields): string[] {
  return cron.hours.flatMap((hour) => cron.minutes.map((minute) => clock(hour, minute)));
}

/**
 * As horas de relogio de um dia que casa, nos modos de campos. Na repeticao por hora elas contam sem parar a partir da
 * data e da hora do agendamento, atravessando os dias: de 5 em 5 horas, depois das 22:00 vem as 03:00.
 */
function timesOfDay(schedule: Schedule, dayKey: string): string[] {
  if (schedule.mode !== "repeat" || schedule.frequency !== "hourly") return [schedule.time];
  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number);
  // Quantas horas de relogio ja se passaram da ancora a meia-noite deste dia; negativo so no dia da propria data.
  const atMidnight = (dayNumberOf(dayKey) - dayNumberOf(schedule.date)) * 24 - hour;
  const first = atMidnight <= 0 ? -atMidnight : (schedule.interval - (atMidnight % schedule.interval)) % schedule.interval;
  const times: string[] = [];
  for (let next = first; next < 24; next += schedule.interval) times.push(clock(next, minute));
  return times;
}

/** Quanto o relogio do fuso esta a frente do UTC naquele instante. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute")) - instant;
}

/**
 * Os instantes das horas de relogio de um dia, em ordem e sem repetidos. Na virada do horario de verao, a hora que o
 * relogio pula vale logo depois do salto (02:30 vira 03:30), e a hora que ele repete vale so na primeira passagem.
 */
function instantsOfDay(dayKey: string, times: readonly string[], timeZone: string): number[] {
  const midnight = Date.parse(dayKey);
  const before = offsetAt(midnight - DAY_MS, timeZone);
  const after = offsetAt(midnight + 2 * DAY_MS, timeZone);
  const instants = times.map((time) => {
    const wallClock = Date.parse(`${dayKey}T${time}:00Z`);
    // Sem virada por perto, um fuso so; e a conta mais barata, para uma expressao de minuto em minuto.
    if (before === after) return wallClock - before;
    const fitting = [wallClock - before, wallClock - after].filter((instant) => instant + offsetAt(instant, timeZone) === wallClock);
    return fitting.length > 0 ? Math.min(...fitting) : wallClock - before;
  });
  return [...new Set(instants)].sort((a, b) => a - b);
}

/**
 * Se a expressao roda duas vezes com menos de `MIN_GAP_MINUTES` entre elas. Os modos de campos repetem de hora em hora no
 * minimo, entao so o cron precisa da conta: dentro do dia, e da ultima hora de um dia para a primeira do seguinte quando
 * ha dois dias seguidos na regra (procurados em quatro anos, com um bissexto).
 */
function runsTooClose(schedule: Schedule, cron: CronFields): boolean {
  const minutes = cronTimes(cron).map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
  if (minutes.some((minute, index) => index > 0 && minute - (minutes[index - 1] as number) < MIN_GAP_MINUTES)) return true;
  const overnight = (minutes[0] as number) + 24 * 60 - (minutes[minutes.length - 1] as number);
  if (overnight >= MIN_GAP_MINUTES) return false;
  let matchedEve = false;
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const matches = dayMatches(schedule, cron, shiftDayKey("2028-01-01", offset));
    if (matches && matchedEve) return true;
    matchedEve = matches;
  }
  return false;
}

/**
 * Os dois agendamentos dizem o mesmo, campo a campo. Quem edita sem mexer no agendamento nao o valida nem o recalcula: a
 * de uma unica vez que ja passou continua podendo ser renomeada.
 */
export function sameSchedule(a: Schedule, b: Schedule): boolean {
  return (Object.keys(a) as (keyof Schedule)[]).every((field) => a[field] === b[field]);
}

/**
 * O que impede o agendamento de ser salvo em `now`, na frase que a tela mostra e a API devolve: o que `scheduleError` diz,
 * execucoes mais proximas que o minimo, ou nenhuma vez pela frente. `null` quando da para salvar.
 */
export function scheduleProblem(schedule: Schedule, now: Date): string | null {
  const error = scheduleError(schedule);
  if (error) return error;
  const cron = schedule.mode === "cron" ? parseCron(schedule.expression) : null;
  if (cron && runsTooClose(schedule, cron)) return `Deixe pelo menos ${MIN_GAP_MINUTES} minutos entre uma execução e outra.`;
  if (nextRuns(schedule, now, 1).length > 0) return null;
  return schedule.mode === "once" ? "Esse horário já passou." : "Esse agendamento nunca vai rodar.";
}

/** As proximas execucoes depois de `from`. Vazio quando o agendamento nao vale ou ja passou. */
export function nextRuns(schedule: Schedule, from: Date, count: number): Date[] {
  if (scheduleError(schedule)) return [];
  const cron = schedule.mode === "cron" ? parseCron(schedule.expression) : null;
  const expressionTimes = cron && cronTimes(cron);
  // A vespera entra porque uma hora pulada no fim de um dia cai no seguinte.
  const eve = shiftDayKey(dayKeyOf(from, schedule.timeZone), -1);
  // A regra nao vale antes da data dela, e a execucao unica pode estar a anos daqui.
  const first = !cron && schedule.date > eve ? schedule.date : eve;
  const runs: Date[] = [];
  const byMonth = cron !== null || (schedule.mode === "repeat" && schedule.frequency === "monthly");
  const end = dayNumberOf(first) + (byMonth ? MONTHS_SEARCH_DAYS : SEARCH_DAYS);
  let next = first;
  while (dayNumberOf(next) < end && runs.length < count) {
    const dayKey = next;
    const month = !byMonth || monthMatches(schedule, cron, dayKey);
    next = month ? shiftDayKey(dayKey, 1) : firstOfNextMonth(dayKey);
    if (!month || !dayMatches(schedule, cron, dayKey)) continue;
    for (const instant of instantsOfDay(dayKey, expressionTimes ?? timesOfDay(schedule, dayKey), schedule.timeZone)) {
      if (instant > from.getTime() && runs.length < count) runs.push(new Date(instant));
    }
  }
  return runs;
}
