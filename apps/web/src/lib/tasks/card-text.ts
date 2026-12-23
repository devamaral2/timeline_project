import type { TaskCardDto, TaskRecurrenceDto } from "@repo/contracts";
import { dayKeyOf, formatTime, relativeDayLabel, shiftDayKey, shortDate, zonedDayStart } from "@repo/timeline";
import { type AgentCard, isAgentCard, isOpenAgentStatus, type ListCard } from "./agent-card";
import { isScheduledTask, scheduledTaskStatusName } from "./scheduled-task";

/**
 * Os textos que a linha das listas (agenda e lista de tarefas) calcula a partir
 * do cartao de tarefa e do instante atual. Sao funcoes puras: quem chama passa
 * o `now`, e os testes fixam o relogio sem depender do fuso da maquina.
 *
 * Todo dia civil sai no fuso da timeline (`dayKeyOf`). "Dia sem hora" e a
 * meia-noite local de `startedAt`.
 */

type RecurrenceRule = TaskRecurrenceDto["rule"];

const MINUTE_MS = 60_000;

/** Status de pessoa que ainda pede acao: so Em aberto (a reservada ficou para depois e nao atrasa). */
const OPEN_HUMAN_STATUSES = ["todo"] as const;

const WEEKDAY_NAMES = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export interface WhenOptions {
  /** A lista pede a regra da serie no lugar do horario, quando a ocorrencia tem uma. */
  ruleInPlaceOfTime?: boolean;
}

/**
 * O quando da linha: "Hoje, 09:00", "Hoje", "Era ontem", "Sem data", "Prazo 30 nov",
 * "na fila · há 3 min", "há 12 min", "aguarda sua resposta" ou a regra da serie.
 */
export function cardWhenLabel(card: ListCard, now: Date, options: WhenOptions = {}): string {
  if (options.ruleInPlaceOfTime && card.recurrence && !card.recurrence.detached) {
    return recurrenceRuleLabel(card.recurrence.rule);
  }
  if (isAgentCard(card)) return agentWhenLabel(card, now);
  if (card.longRunning) {
    return card.estimatedFinishAt ? `Prazo ${dayMonthLabel(dayKeyOf(card.estimatedFinishAt))}` : "Sem data";
  }
  if (!card.startedAt) return "Sem data";
  return dayWhenLabel(card.startedAt, card.status, now);
}

/** O quando da linha de tarefa em duas partes: o relativo ("atrasada 1 dia", "hoje", "em 12 dias") e a data com hora. */
export interface CardWhen {
  relative?: string;
  /** O relativo é o de atrasada: a tela o pinta de `--destructive`. */
  overdue: boolean;
  /** "13/12, 18:00" (ou só "13/12" no dia sem hora; só "18:30" quando é hoje). */
  absolute?: string;
}

const MS_PER_DAY = 86_400_000;

function dayDistance(dayKey: string, todayKey: string): number {
  return Math.round((Date.parse(`${dayKey}T00:00:00Z`) - Date.parse(`${todayKey}T00:00:00Z`)) / MS_PER_DAY);
}

/** "13/12": a data curta numérica da linha. */
function numericDay(dayKey: string): string {
  const [, month, day] = dayKey.split("-");
  return `${day}/${month}`;
}

const plural = (count: number) => `${count} ${count === 1 ? "dia" : "dias"}`;

/**
 * O quando da linha de tarefa (ADR 0047, prancha Cards): "atrasada 1 dia 13/12, 18:00", "hoje 18:30", "em 1 dia 15/12, 09:00",
 * "em 12 dias 26/12, 10:00". Sem data, `null` (a linha não escreve nada). A tarefa longa conta pelo prazo. Só a Em aberto
 * atrasa; as demais de um dia passado dizem só a data. A regra da série, quando a lista a pede, vem no lugar.
 */
export function cardWhenParts(card: TaskCardDto, now: Date, options: WhenOptions = {}): CardWhen | null {
  if (options.ruleInPlaceOfTime && card.recurrence && !card.recurrence.detached) {
    return { relative: recurrenceRuleLabel(card.recurrence.rule), overdue: false };
  }
  const instant = card.longRunning ? card.estimatedFinishAt : card.startedAt;
  if (!instant) return null;
  const dayKey = dayKeyOf(instant);
  const distance = dayDistance(dayKey, dayKeyOf(now));
  const time = isDayStart(instant) ? null : formatTime(instant);
  const prefix = card.longRunning ? "prazo " : "";
  if (distance === 0) return { relative: `${prefix}hoje`.trim(), overdue: false, absolute: time ?? undefined };
  const absolute = time ? `${numericDay(dayKey)}, ${time}` : numericDay(dayKey);
  if (distance > 0) return { relative: `${prefix}em ${plural(distance)}`, overdue: false, absolute };
  if (card.status !== "todo") return { overdue: false, absolute };
  return { relative: `atrasada ${plural(-distance)}`, overdue: true, absolute };
}

/**
 * Atrasado: a fazer com o dia ja passado, ou tarefa longa, ainda aberta, com o
 * prazo (o dia de `estimatedFinishAt`) ja passado. Tarefa de agente nao atrasa.
 */
export function cardIsOverdue(card: ListCard, now: Date): boolean {
  if (isAgentCard(card)) return false;
  const todayKey = dayKeyOf(now);
  if (card.longRunning) {
    return (
      card.estimatedFinishAt !== undefined &&
      card.status !== undefined &&
      (OPEN_HUMAN_STATUSES as readonly string[]).includes(card.status) &&
      dayKeyOf(card.estimatedFinishAt) < todayKey
    );
  }
  return card.status === "todo" && card.startedAt !== undefined && dayKeyOf(card.startedAt) < todayKey;
}

/**
 * A duracao: fim planejado menos inicio, "50 min", "1h30", "2h". Sem os dois
 * instantes, ou na tarefa longa e no dia sem hora, nao ha duracao.
 */
export function cardDurationLabel(card: Pick<TaskCardDto, "longRunning" | "startedAt" | "estimatedFinishAt">): string | null {
  if (card.longRunning || !card.startedAt || !card.estimatedFinishAt) return null;
  if (isDayStart(card.startedAt)) return null;
  const minutes = Math.round((new Date(card.estimatedFinishAt).getTime() - new Date(card.startedAt).getTime()) / MINUTE_MS);
  if (minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h${String(rest).padStart(2, "0")}` : `${hours}h`;
}

/** A regra da serie em texto: "Todo dia, 18:00", "Seg, qua e sex, 18:30". */
export function recurrenceRuleLabel(rule: RecurrenceRule): string {
  return capitalize(`${ruleDaysLabel(rule)}, ${rule.timeOfDay}`);
}

function ruleDaysLabel(rule: RecurrenceRule): string {
  const every = rule.interval;
  switch (rule.frequency) {
    case "daily":
      return every === 1 ? "todo dia" : `a cada ${every} dias`;
    case "weekly": {
      const days = weekdayList(rule.byWeekday ?? 0);
      return every === 1 ? days : `a cada ${every} semanas, ${days}`;
    }
    case "monthly":
      return every === 1
        ? `todo dia ${rule.byMonthDay ?? ""}`
        : `a cada ${every} meses, dia ${rule.byMonthDay ?? ""}`;
    case "yearly":
      return `todo ano, ${rule.byMonthDay ?? ""}/${rule.byMonth ?? ""}`;
  }
}

/** Os dias do bitmask (bit 0 = domingo): "seg, qua e sex". */
function weekdayList(mask: number): string {
  const names = WEEKDAY_NAMES.filter((_, index) => (mask & (1 << index)) !== 0);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

function agentWhenLabel(card: AgentCard, now: Date): string {
  // A agendada diz em que estado do agendamento está; terminada de vez (falhou, cancelada), segue a regra comum.
  if (isScheduledTask(card) && (isOpenAgentStatus(card.status) || card.status === "awaiting_activation")) return scheduledTaskStatusName(card.status);
  if (card.status === "waiting") return "aguarda sua resposta";
  if (card.status === "queued") {
    return card.startedAt ? `na fila · ${elapsedLabel(card.startedAt, now)}` : "na fila";
  }
  if (!card.startedAt) return "Sem data";
  return elapsedLabel(card.startedAt, now);
}

function dayWhenLabel(startedAt: string, status: TaskCardDto["status"], now: Date): string {
  const dayKey = dayKeyOf(startedAt);
  const todayKey = dayKeyOf(now);
  if (status === "todo" && dayKey < todayKey) {
    return dayKey === shiftDayKey(todayKey, -1) ? "Era ontem" : `Era ${dayMonthLabel(dayKey)}`;
  }
  const isNearToday = [shiftDayKey(todayKey, -1), todayKey, shiftDayKey(todayKey, 1)].includes(dayKey);
  const day = isNearToday ? relativeDayLabel(dayKey, todayKey) : dayMonthLabel(dayKey);
  return isDayStart(startedAt) ? day : `${day}, ${formatTime(startedAt)}`;
}

/** "há 12 min", "há 2 h", "há 3 dias"; menos de um minuto, "agora". */
export function elapsedLabel(instant: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(instant).getTime()) / MINUTE_MS));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** "30 nov": o formatador de data curta da timeline, em minusculas. */
function dayMonthLabel(dayKey: string): string {
  return shortDate(dayKey).toLowerCase();
}

/**
 * As tags que cabem na única fileira da Linha Pura, e quantas sobraram. O `+N`
 * conta o excedente para a linha nunca quebrar nem empurrar o título.
 */
export function visibleRowTags(tags: readonly string[], limit: number): { visible: string[]; hidden: number } {
  const visible = tags.slice(0, Math.max(0, limit));
  return { visible, hidden: tags.length - visible.length };
}

function isDayStart(instant: string): boolean {
  return new Date(instant).getTime() === zonedDayStart(dayKeyOf(instant)).getTime();
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}
