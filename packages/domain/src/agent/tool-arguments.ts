import { WORKOUT_CODES, type WorkoutCode } from "../artifacts/types/training-data";
import type { SleepData } from "../artifacts/types/sleep-data";
import { RECURRENCE_FREQUENCIES, type RecurrenceFrequency } from "../recurrences/contracts/recurrence-rule";
import { WEEKDAYS, type AgentNewSeries, type AgentSeriesEdit, type Weekday } from "../recurrences/services/series-rules";
import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES, type HumanTaskKind, type HumanTaskStatus, type TaskPriority } from "../sets";
import type { AgentArtifactEdit, AgentNewNote, AgentNewSubtask, AgentNewTask, AgentTaskEdit } from "./agent-changes";
import type { AgentArtifactFields, AgentTaskFields, AgentWorkoutInput } from "./agent-edits";

/** Os argumentos de uma ferramenta, como o modelo os mandou: nada aqui e confiavel ate passar por estas funcoes. */
export type Params = Record<string, unknown>;

export const NAME_MAX = 200;
export const BODY_MAX = 100_000;
/** O texto do que foi comido num alimento, o mesmo teto da API. */
export const FOODS_MAX = 4_000;
const ID_MAX = 128;
const LOCATION_MAX = 300;

export function asObject(value: unknown, label: string): Params {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`"${label}" must be an object`);
  return value as Params;
}

/**
 * Recusa o argumento que a ferramenta nao conhece, com a razao. E assim que "apagar" nunca passa em silencio: nao ha
 * ferramenta nem campo que apague, e quem tenta ouve isso, em vez de a chamada parecer ter funcionado.
 */
export function onlyKeys(params: Params, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(params)) {
    if (allowed.includes(key)) continue;
    const removal = /delete|remove|erase|drop|destroy/i.test(key);
    throw new Error(
      `${label}: unknown argument "${key}"${removal ? ". This agent cannot delete anything: nothing can be removed with these tools" : ""}`,
    );
  }
}

export function required(params: Params, key: string, max: number): string {
  const value = params[key];
  if (typeof value !== "string" || value.trim() === "") throw new Error(`The argument "${key}" must be a non-empty string`);
  if (value.length > max) throw new Error(`The argument "${key}" is longer than ${max} characters`);
  return value;
}

export function optionalText(params: Params, key: string, max: number): string | undefined {
  if (params[key] === undefined || params[key] === null) return undefined;
  return required(params, key, max);
}

/** Um texto que pode ser vazio (tirar o local, por exemplo). */
function maybeEmptyText(params: Params, key: string, max: number): string | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`The argument "${key}" must be a string`);
  if (value.length > max) throw new Error(`The argument "${key}" is longer than ${max} characters`);
  return value;
}

export function optionalTags(params: Params): string[] | undefined {
  const value = params.tags;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== "string")) {
    throw new Error('The argument "tags" must be a list of strings');
  }
  return value as string[];
}

export function optionalInstant(params: Params, key: string): Date | undefined {
  const value = optionalText(params, key, 64);
  if (value === undefined) return undefined;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) throw new Error(`The argument "${key}" must be an ISO 8601 date and time`);
  return instant;
}

/** O horario de uma edicao: ausente nao muda e `null` tira o horario da tarefa. */
function clearableInstant(params: Params, key: string): Date | null | undefined {
  return params[key] === null ? null : optionalInstant(params, key);
}

export function optionalLimit(params: Params): number | undefined {
  const value = params.limit;
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error('The argument "limit" must be an integer');
  return value;
}

function optionalInteger(params: Params, key: string): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`The argument "${key}" must be an integer`);
  return value;
}

function optionalBoolean(params: Params, key: string): boolean | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new Error(`The argument "${key}" must be true or false`);
  return value;
}

function optionalOneOf<T extends string>(params: Params, key: string, allowed: readonly T[]): T | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (!allowed.includes(value as T)) throw new Error(`The argument "${key}" must be one of: ${allowed.join(", ")}`);
  return value as T;
}

export function objectList(params: Params, key: string): Params[] {
  const value = params[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`The argument "${key}" must be a list`);
  return value.map((item, index) => asObject(item, `${key}[${index}]`));
}

const SLEEP_TEXT_KEYS = ["date", "bedtime", "wakeTime"] as const;
const SLEEP_NUMBER_KEYS = [
  "trackedSleepTime", "score", "deepMinutes", "lightMinutes", "remMinutes", "awakeMinutes", "restingHeartRateBpm", "awakenings",
] as const;
export const SLEEP_KEYS = [...SLEEP_TEXT_KEYS, ...SLEEP_NUMBER_KEYS] as const;

/** Da noite dita, so o que foi dito: `null` e ausente ficam de fora e `0` entra como valor. */
export function parseSleep(value: unknown, label: string): Partial<SleepData> | undefined {
  if (value === undefined || value === null) return undefined;
  const params = asObject(value, label);
  onlyKeys(params, SLEEP_KEYS, label);
  const sleep: Record<string, string | number> = {};
  for (const key of SLEEP_TEXT_KEYS) {
    const said = params[key];
    if (said === undefined || said === null) continue;
    if (typeof said !== "string") throw new Error(`${label}.${key} must be a string`);
    sleep[key] = said;
  }
  for (const key of SLEEP_NUMBER_KEYS) {
    const said = params[key];
    if (said === undefined || said === null) continue;
    if (typeof said !== "number" || !Number.isFinite(said)) throw new Error(`${label}.${key} must be a number`);
    sleep[key] = said;
  }
  return sleep as Partial<SleepData>;
}

const NEW_TASK_KEYS = [
  "name", "kind", "status", "priority", "longRunning", "startedAt", "estimatedFinishAt", "description", "location", "tags",
  "projectId", "project", "subtaskOf", "foods", "foodName", "sleep",
] as const;

export function parseNewTask(params: Params, label: string): AgentNewTask {
  onlyKeys(params, NEW_TASK_KEYS, label);
  return {
    name: required(params, "name", NAME_MAX),
    kind: optionalOneOf<HumanTaskKind>(params, "kind", HUMAN_KINDS),
    status: optionalOneOf<HumanTaskStatus>(params, "status", HUMAN_STATUSES),
    priority: optionalOneOf<TaskPriority>(params, "priority", PRIORITIES),
    longRunning: optionalBoolean(params, "longRunning"),
    startedAt: optionalInstant(params, "startedAt"),
    estimatedFinishAt: optionalInstant(params, "estimatedFinishAt"),
    description: optionalText(params, "description", BODY_MAX),
    location: optionalText(params, "location", LOCATION_MAX),
    tags: optionalTags(params),
    projectId: optionalText(params, "projectId", ID_MAX),
    project: optionalText(params, "project", NAME_MAX),
    subtaskOf: optionalInteger(params, "subtaskOf"),
    foods: optionalText(params, "foods", FOODS_MAX),
    foodName: optionalText(params, "foodName", NAME_MAX),
    sleep: parseSleep(params.sleep, `${label}.sleep`),
  };
}

const NOTE_KEYS = ["name", "content", "tags", "projectId", "project", "taskIndex", "taskId"] as const;

export function parseNote(params: Params, label: string): AgentNewNote {
  onlyKeys(params, NOTE_KEYS, label);
  return {
    name: required(params, "name", NAME_MAX),
    content: required(params, "content", BODY_MAX),
    tags: optionalTags(params),
    projectId: optionalText(params, "projectId", ID_MAX),
    project: optionalText(params, "project", NAME_MAX),
    taskIndex: optionalInteger(params, "taskIndex"),
    taskId: optionalText(params, "taskId", ID_MAX),
  };
}

const TASK_FIELD_KEYS = [
  "name", "kind", "status", "priority", "description", "location", "startedAt", "estimatedFinishAt", "finishedAt", "tags",
  "longRunning", "projectId",
] as const;

/** Os campos que uma edicao de tarefa pode mudar: ausente nao muda, e `null` tira o horario ou a conclusao. */
export function parseTaskFields(params: Params): AgentTaskFields {
  return {
    name: optionalText(params, "name", NAME_MAX),
    kind: optionalOneOf<HumanTaskKind>(params, "kind", HUMAN_KINDS),
    status: optionalOneOf<HumanTaskStatus>(params, "status", HUMAN_STATUSES),
    priority: optionalOneOf<TaskPriority>(params, "priority", PRIORITIES),
    description: maybeEmptyText(params, "description", BODY_MAX),
    location: maybeEmptyText(params, "location", LOCATION_MAX),
    startedAt: clearableInstant(params, "startedAt"),
    estimatedFinishAt: clearableInstant(params, "estimatedFinishAt"),
    finishedAt: clearableInstant(params, "finishedAt"),
    tags: optionalTags(params),
    longRunning: optionalBoolean(params, "longRunning"),
    projectId: optionalText(params, "projectId", ID_MAX),
  };
}

/** Sem campo nenhum, nao ha edicao: a ferramenta diz isso em vez de gravar nada e parecer ter mudado. */
function assertSomething(fields: object, label: string): void {
  if (Object.values(fields).every((value) => value === undefined)) throw new Error(`${label}: nothing to change, give at least one field`);
}

export function parseTaskUpdate(params: Params): AgentTaskFields & { id: string } {
  onlyKeys(params, ["id", ...TASK_FIELD_KEYS], "update_task");
  const fields = parseTaskFields(params);
  assertSomething(fields, "update_task");
  return { id: required(params, "id", ID_MAX), ...fields };
}

const NEW_SUBTASK_KEYS = ["name", "status", "priority", "startedAt", "estimatedFinishAt", "description"] as const;

function parseSubtask(params: Params, label: string): AgentNewSubtask {
  onlyKeys(params, NEW_SUBTASK_KEYS, label);
  return {
    name: required(params, "name", NAME_MAX),
    status: optionalOneOf<HumanTaskStatus>(params, "status", HUMAN_STATUSES),
    priority: optionalOneOf<TaskPriority>(params, "priority", PRIORITIES),
    startedAt: optionalInstant(params, "startedAt"),
    estimatedFinishAt: optionalInstant(params, "estimatedFinishAt"),
    description: optionalText(params, "description", BODY_MAX),
  };
}

export function parseTaskEdit(params: Params, label: string): AgentTaskEdit {
  onlyKeys(params, ["id", ...TASK_FIELD_KEYS, "project", "subtasks"], label);
  const subtasks = objectList(params, "subtasks").map((item, index) => parseSubtask(item, `${label}.subtasks[${index}]`));
  const project = optionalText(params, "project", NAME_MAX);
  const fields = parseTaskFields(params);
  if (subtasks.length === 0 && project === undefined) assertSomething(fields, label);
  return { id: required(params, "id", ID_MAX), ...fields, ...(project ? { project } : {}), ...(subtasks.length ? { subtasks } : {}) };
}

const ARTIFACT_FIELD_KEYS = ["name", "tags", "projectId", "content", "sleep", "workouts"] as const;

export function parseArtifactFields(params: Params, label: string, allowEmpty = false): AgentArtifactFields {
  const fields: AgentArtifactFields = {
    name: optionalText(params, "name", NAME_MAX),
    tags: optionalTags(params),
    projectId: optionalText(params, "projectId", ID_MAX),
    content: optionalText(params, "content", BODY_MAX),
    sleep: parseSleep(params.sleep, `${label}.sleep`),
    workouts: parseWorkouts(params.workouts, `${label}.workouts`),
  };
  if (!allowEmpty) assertSomething(fields, label);
  return fields;
}

export function parseArtifactUpdate(params: Params): AgentArtifactFields & { id: string } {
  onlyKeys(params, ["id", ...ARTIFACT_FIELD_KEYS], "update_artifact");
  return { id: required(params, "id", ID_MAX), ...parseArtifactFields(params, "update_artifact") };
}

export function parseArtifactEdit(params: Params, label: string): AgentArtifactEdit {
  onlyKeys(params, ["id", ...ARTIFACT_FIELD_KEYS, "project"], label);
  const project = optionalText(params, "project", NAME_MAX);
  return { id: required(params, "id", ID_MAX), ...(project ? { project } : {}), ...parseArtifactFields(params, label, project !== undefined) };
}

const WORKOUT_KEYS = ["workoutCode", "duration", "calories", "pace", "distance", "sets"] as const;
const SET_KEYS = ["exercise", "repetitions", "weight"] as const;

function finiteNumber(params: Params, key: string, label: string): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label}.${key} must be a number`);
  return value;
}

/** A lista COMPLETA de treinos que fica: `[]` limpa. Ausente (ou `null`) nao muda o treino. */
export function parseWorkouts(value: unknown, label: string): AgentWorkoutInput[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error(`"${label}" must be a list`);
  return value.map((item, index): AgentWorkoutInput => {
    const at = `${label}[${index}]`;
    const params = asObject(item, at);
    onlyKeys(params, WORKOUT_KEYS, at);
    const duration = finiteNumber(params, "duration", at);
    if (duration === undefined) throw new Error(`${at}.duration is required (minutes)`);
    const sets = params.sets === undefined || params.sets === null ? undefined : objectList(params, "sets").map((set, at2) => {
      const label2 = `${at}.sets[${at2}]`;
      onlyKeys(set, SET_KEYS, label2);
      return {
        exercise: required(set, "exercise", NAME_MAX),
        repetitions: finiteNumber(set, "repetitions", label2) ?? 0,
        weight: finiteNumber(set, "weight", label2) ?? 0,
      };
    });
    return {
      workoutCode: optionalOneOf<WorkoutCode>(params, "workoutCode", WORKOUT_CODES) ?? failRequired(at, "workoutCode"),
      duration,
      calories: finiteNumber(params, "calories", at),
      pace: finiteNumber(params, "pace", at),
      distance: finiteNumber(params, "distance", at),
      ...(sets ? { sets } : {}),
    };
  });
}

function failRequired(label: string, key: string): never {
  throw new Error(`${label}.${key} is required`);
}

const SERIES_CADENCE_KEYS = ["frequency", "interval", "weekdays", "monthDay", "month", "timeOfDay", "durationMinutes", "startsOn", "endsOn"] as const;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function optionalDay(params: Params, key: string): string | undefined {
  const value = optionalText(params, key, 10);
  if (value !== undefined && !DAY.test(value)) throw new Error(`The argument "${key}" must be a date, YYYY-MM-DD`);
  return value;
}

function optionalIntegerIn(params: Params, key: string, min: number, max: number): number | undefined {
  const value = optionalInteger(params, key);
  if (value !== undefined && (value < min || value > max)) throw new Error(`The argument "${key}" must be between ${min} and ${max}`);
  return value;
}

function parseWeekdays(params: Params): Weekday[] | undefined {
  const value = params.weekdays;
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((day) => !WEEKDAYS.includes(day as Weekday))) {
    throw new Error(`The argument "weekdays" must be a list of: ${WEEKDAYS.join(", ")}`);
  }
  return value as Weekday[];
}

/** O que dita a cadencia de uma serie; o que nao foi dito fica ausente e o servidor aplica o padrao. */
function parseCadence(params: Params): Omit<AgentSeriesEdit, "id"> {
  const timeOfDay = optionalText(params, "timeOfDay", 5);
  if (timeOfDay !== undefined && !TIME_OF_DAY.test(timeOfDay)) throw new Error('The argument "timeOfDay" must be HH:MM');
  return {
    frequency: optionalOneOf<RecurrenceFrequency>(params, "frequency", RECURRENCE_FREQUENCIES),
    interval: optionalIntegerIn(params, "interval", 1, 1000),
    weekdays: parseWeekdays(params),
    monthDay: optionalIntegerIn(params, "monthDay", 1, 31),
    month: optionalIntegerIn(params, "month", 1, 12),
    timeOfDay,
    durationMinutes: optionalIntegerIn(params, "durationMinutes", 1, 60 * 24 * 366),
    startsOn: optionalDay(params, "startsOn"),
    endsOn: optionalDay(params, "endsOn"),
  };
}

const NEW_SERIES_KEYS = ["name", "kind", "status", "priority", "description", "location", "tags", "projectId", "project", ...SERIES_CADENCE_KEYS] as const;

export function parseNewSeries(params: Params, label: string): AgentNewSeries {
  onlyKeys(params, NEW_SERIES_KEYS, label);
  const { frequency, ...cadence } = parseCadence(params);
  if (frequency === undefined) throw new Error(`${label}.frequency is required: ${RECURRENCE_FREQUENCIES.join(", ")}`);
  return {
    name: required(params, "name", NAME_MAX),
    kind: optionalOneOf<HumanTaskKind>(params, "kind", HUMAN_KINDS),
    status: optionalOneOf<HumanTaskStatus>(params, "status", HUMAN_STATUSES),
    priority: optionalOneOf<TaskPriority>(params, "priority", PRIORITIES),
    description: optionalText(params, "description", BODY_MAX),
    location: optionalText(params, "location", LOCATION_MAX),
    tags: optionalTags(params),
    projectId: optionalText(params, "projectId", ID_MAX),
    project: optionalText(params, "project", NAME_MAX),
    frequency,
    ...cadence,
  };
}

const SERIES_EDIT_KEYS = ["id", "name", "description", "location", "priority", "tags", ...SERIES_CADENCE_KEYS] as const;

export function parseSeriesEdit(params: Params, label: string): AgentSeriesEdit {
  onlyKeys(params, SERIES_EDIT_KEYS, label);
  const edit: AgentSeriesEdit = {
    id: required(params, "id", ID_MAX),
    name: optionalText(params, "name", NAME_MAX),
    description: maybeEmptyText(params, "description", BODY_MAX),
    location: maybeEmptyText(params, "location", LOCATION_MAX),
    priority: optionalOneOf<TaskPriority>(params, "priority", PRIORITIES),
    tags: optionalTags(params),
    ...parseCadence(params),
  };
  const { id: _id, ...fields } = edit;
  assertSomething(fields, label);
  return edit;
}
