import { weekdayIndexOf } from "@repo/timeline";
import type { HumanTaskKind, HumanTaskStatus, TaskPriority } from "../../sets";
import type { RecurrenceFrequency, RecurrenceRule } from "../contracts/recurrence-rule";
import type { Recurrence } from "../entities/recurrence.entity";
import { type SeriesTemplateInput, storedTemplateOf } from "./recurrence-templates";

/**
 * Do que o agente escreveu para a regra do dominio. Os padroes sao do servidor: o usuario nao e perguntado sobre intervalo,
 * dia da semana, dia do mes, duracao ou inicio.
 */

/** Hora usada quando o usuario nao disse a que horas a serie acontece. */
export const DEFAULT_TIME_OF_DAY = "09:00";

/** Domingo primeiro, a mesma ordem da mascara `byWeekday` e de `weekdayIndexOf`. */
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Uma regra que o dominio nao aceita ou que contradiz o que o usuario disse. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleError";
  }
}

/** A cadencia de uma serie: o que o agente diz dela. Tudo o que ele nao disse e `undefined`. */
export interface SeriesCadence {
  frequency: RecurrenceFrequency;
  interval?: number;
  weekdays?: readonly Weekday[];
  monthDay?: number;
  month?: number;
  /** HH:MM. Ausente, o padrao do servidor. */
  timeOfDay?: string;
  durationMinutes?: number;
  startsOn?: string;
  endsOn?: string;
}

/** Uma serie nova. O template nao traz artefatos: quem cria artefatos e outro passo. */
export interface AgentNewSeries extends SeriesCadence {
  name: string;
  kind?: HumanTaskKind;
  /** Ausente, cada ocorrencia so marca um horario. Com status, cada uma e acompanhada. */
  status?: HumanTaskStatus;
  priority?: TaskPriority;
  description?: string;
  /** O lugar que o usuario disse, como ele disse. Quem prepara o lote o procura no mapa. */
  location?: string;
  tags?: string[];
  /** O projeto da serie, pelo nome: um que a pessoa ja tem ou um novo, criado no mesmo lote. */
  project?: string;
  projectId?: string;
}

/** Uma mudanca numa serie que ja existe. Ausente nao muda; `description` e `location` vazios tiram o campo. */
export interface AgentSeriesEdit extends Partial<SeriesCadence> {
  id: string;
  name?: string;
  description?: string;
  location?: string;
  priority?: TaskPriority;
  tags?: string[];
}

export function buildRule(cadence: SeriesCadence & { timeOfDay: string }, today: string, timeZone: string): RecurrenceRule {
  const startsOn = cadence.startsOn ?? today;
  const [, startMonth, startDay] = startsOn.split("-").map(Number) as [number, number, number];
  if (cadence.weekdays?.length && cadence.frequency !== "weekly") {
    throw new RuleError("weekdays só vale com frequência semanal");
  }
  if (cadence.monthDay !== undefined && cadence.frequency !== "monthly" && cadence.frequency !== "yearly") {
    throw new RuleError("monthDay só vale com frequência mensal ou anual");
  }
  if (cadence.month !== undefined && cadence.frequency !== "yearly") throw new RuleError("month só vale com frequência anual");
  if (cadence.endsOn !== undefined && cadence.endsOn < startsOn) throw new RuleError("a série termina antes de começar");

  const rule: RecurrenceRule = {
    frequency: cadence.frequency, interval: cadence.interval ?? 1, timeOfDay: cadence.timeOfDay, timeZone, startsOn,
  };
  if (cadence.frequency === "weekly") {
    const indexes = cadence.weekdays?.length
      ? cadence.weekdays.map((code) => WEEKDAYS.indexOf(code))
      : [weekdayIndexOf(startsOn)];
    rule.byWeekday = indexes.reduce((mask, index) => mask | (1 << index), 0);
  }
  if (cadence.frequency === "monthly" || cadence.frequency === "yearly") rule.byMonthDay = cadence.monthDay ?? startDay;
  if (cadence.frequency === "yearly") rule.byMonth = cadence.month ?? startMonth;
  if (cadence.durationMinutes !== undefined) rule.durationMinutes = cadence.durationMinutes;
  if (cadence.endsOn !== undefined) rule.endsOn = cadence.endsOn;
  return rule;
}

/** A regra e o template (ainda sem resolver) de uma serie nova. */
export function newSeriesOf(series: AgentNewSeries, today: string, timeZone: string): { rule: RecurrenceRule; template: SeriesTemplateInput } {
  const rule = buildRule({ ...series, timeOfDay: series.timeOfDay ?? DEFAULT_TIME_OF_DAY }, today, timeZone);
  const template: SeriesTemplateInput = {
    kind: series.kind,
    name: series.name,
    ...(series.status ? { status: series.status } : {}),
    ...(series.priority ? { priority: series.priority } : {}),
    ...(series.description ? { description: series.description } : {}),
    ...(series.location?.trim() ? { location: series.location.trim() } : {}),
    ...(series.tags?.length ? { tags: series.tags } : {}),
    ...(series.projectId ? { projectId: series.projectId } : {}),
  };
  return { rule, template };
}

function baseOf(rule: Readonly<RecurrenceRule>): SeriesCadence & { timeOfDay: string } {
  return {
    frequency: rule.frequency, interval: rule.interval,
    weekdays: rule.byWeekday === undefined ? undefined : WEEKDAYS.filter((_, index) => ((rule.byWeekday as number) & (1 << index)) !== 0),
    monthDay: rule.byMonthDay, month: rule.byMonth, timeOfDay: rule.timeOfDay,
    durationMinutes: rule.durationMinutes, startsOn: rule.startsOn, endsOn: rule.endsOn,
  };
}

/** O que a edicao muda, ou nada: edicao sem campo novo nao e um pedido. */
export function changesNothing(edit: AgentSeriesEdit): boolean {
  const { id: _id, ...fields } = edit;
  return Object.values(fields).every((value) => value === null || value === undefined);
}

/** A mudanca de uma serie, ainda sem resolver: so a regra, ou a regra e o template inteiro (os artefatos da serie ficam). */
export interface RecurrenceRevision {
  /** So o que muda; uma chave com `undefined` remove o campo opcional da regra. */
  rule: Partial<RecurrenceRule>;
  /** Substitui o template. Ausente, o da serie fica. */
  template?: SeriesTemplateInput;
}

/**
 * Alteracao parcial da serie, de hoje em diante: parte da regra e do template como estao e muda so o que foi pedido.
 * Trocar a frequencia descarta o que era da anterior (dias da semana, dia do mes).
 */
export function planSeriesEdit(current: Recurrence, edit: AgentSeriesEdit, timeZone: string): RecurrenceRevision {
  const base = baseOf(current.rule);
  const frequency = edit.frequency ?? base.frequency;
  const keeps = frequency === base.frequency;
  const merged: SeriesCadence & { timeOfDay: string } = {
    frequency,
    interval: edit.interval ?? base.interval,
    weekdays: edit.weekdays ?? (keeps ? base.weekdays : undefined),
    monthDay: edit.monthDay ?? (frequency === "monthly" || frequency === "yearly" ? base.monthDay : undefined),
    month: edit.month ?? (keeps ? base.month : undefined),
    timeOfDay: edit.timeOfDay ?? base.timeOfDay,
    durationMinutes: edit.durationMinutes ?? base.durationMinutes,
    startsOn: edit.startsOn ?? base.startsOn,
    endsOn: edit.endsOn ?? base.endsOn,
  };
  // Chaves ausentes da regra nova viram `undefined`: o merge da entidade as removeria da regra.
  const rule = {
    byWeekday: undefined, byMonthDay: undefined, byMonth: undefined, durationMinutes: undefined, endsOn: undefined,
    ...buildRule(merged, current.rule.startsOn, timeZone),
  };

  // `location` ausente vale como "nao muda"; texto vazio tira o local da serie.
  const location = edit.location;
  if (edit.name == null && edit.description == null && edit.tags == null && edit.priority == null && location === undefined) {
    return { rule };
  }

  const stored = storedTemplateOf(current);
  const place = (location ?? stored.location)?.trim();
  return {
    rule,
    template: {
      kind: stored.kind,
      ...(stored.status ? { status: stored.status } : {}),
      name: edit.name ?? stored.name,
      description: edit.description ?? stored.description,
      ...(place ? { location: place } : {}),
      tags: edit.tags ?? stored.tags,
      priority: edit.priority ?? stored.priority,
      notifyOffsetsMinutes: stored.notifyOffsetsMinutes,
      ...(stored.parentTaskId ? { parentTaskId: stored.parentTaskId } : {}),
      ...(stored.projectId ? { projectId: stored.projectId } : {}),
    },
  };
}
