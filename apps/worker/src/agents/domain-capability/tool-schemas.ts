import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES, RECURRENCE_FREQUENCIES, WEEKDAYS, WORKOUT_CODES } from "@repo/domain";

/** Os esquemas JSON que o modelo ve. A validacao de verdade esta em `tool-arguments.ts` e no dominio. */

const instant = { type: "string", description: "ISO 8601 date and time with offset, e.g. 2026-12-20T15:00:00-03:00." };
const clearableInstant = { type: ["string", "null"], description: `${instant.description} null clears it.` };

export const SLEEP_SCHEMA = {
  type: "object",
  description: "A night of sleep. Only the fields the user said; 0 is a value (zero awakenings).",
  properties: {
    date: { type: "string", description: "The day the person woke up, YYYY-MM-DD." },
    trackedSleepTime: { type: "number", description: "Total minutes asleep." },
    score: { type: "number", description: "0 to 100." },
    bedtime: { type: "string", description: "Local time they went to bed, HH:MM." },
    wakeTime: { type: "string", description: "Local time they woke up, HH:MM." },
    deepMinutes: { type: "number" },
    lightMinutes: { type: "number" },
    remMinutes: { type: "number" },
    awakeMinutes: { type: "number" },
    restingHeartRateBpm: { type: "number" },
    awakenings: { type: "integer" },
  },
  additionalProperties: false,
} as const;

/** O projeto pelo nome: um que a pessoa ja tem ou um novo, criado junto com o resto da chamada (tudo ou nada). */
const PROJECT_NAME = {
  type: "string",
  description: "The project by NAME: one the user already has (case and accents do not matter) or a new one, created with this same call. Give project or projectId, not both.",
} as const;

/** A lista COMPLETA de treinos de um treino: o que fica, nao so o que muda. */
export const WORKOUTS_SCHEMA = {
  type: "array",
  description:
    "Training only. The COMPLETE list of workouts that remains (not only what changes); [] clears them. The server names each workout from its code and sums the calories. A workout in the same position and with the same code keeps its id and, if calories is omitted, its calories.",
  items: {
    type: "object",
    properties: {
      workoutCode: { type: "string", enum: [...WORKOUT_CODES] },
      duration: { type: "number", description: "Minutes." },
      calories: { type: "number", description: "Calories burned in this workout; omit to keep the ones it had (0 if new)." },
      pace: { type: "number", description: "min/km. Only walking, treadmill and running." },
      distance: { type: "number", description: "km. Only walking, treadmill and running." },
      sets: {
        type: "array",
        description: "Only weightlifting.",
        items: {
          type: "object",
          properties: {
            exercise: { type: "string" },
            repetitions: { type: "number" },
            weight: { type: "number", description: "kg." },
          },
          required: ["exercise", "repetitions", "weight"],
          additionalProperties: false,
        },
      },
    },
    required: ["workoutCode", "duration"],
    additionalProperties: false,
  },
} as const;

/** A cadencia de uma serie; o que nao foi dito o servidor decide (intervalo 1, hora 09:00, dia da semana ou do mes de inicio). */
const SERIES_CADENCE_SCHEMA = {
  frequency: { type: "string", enum: [...RECURRENCE_FREQUENCIES] },
  interval: { type: "integer", minimum: 1, description: "Every N days, weeks, months or years. Omit for 1." },
  weekdays: { type: "array", items: { type: "string", enum: [...WEEKDAYS] }, description: "Only weekly. Omit for the weekday of the start." },
  monthDay: { type: "integer", minimum: 1, maximum: 31, description: "Only monthly and yearly. Omit for the day of the start." },
  month: { type: "integer", minimum: 1, maximum: 12, description: "Only yearly. Omit for the month of the start." },
  timeOfDay: { type: "string", description: "HH:MM, local time. Omit for 09:00." },
  durationMinutes: { type: "integer", minimum: 1 },
  startsOn: { type: "string", description: "YYYY-MM-DD. Omit for today." },
  endsOn: { type: "string", description: "YYYY-MM-DD, the last day." },
} as const;

/** Uma serie nova. Cada ocorrencia copia o template; a primeira de hoje em diante e gravada junto, as demais saem da agenda. */
export const NEW_SERIES_SCHEMA = {
  type: "object",
  description: "A recurring task (every Monday, every month on the 5th...). Each occurrence is a task that copies name, kind, status and the rest.",
  properties: {
    name: { type: "string" },
    kind: { type: "string", enum: [...HUMAN_KINDS] },
    status: { type: "string", enum: [...HUMAN_STATUSES], description: "Omit for occurrences that only mark a time." },
    priority: { type: "string", enum: [...PRIORITIES] },
    description: { type: "string" },
    location: { type: "string", description: "Where it happens, as the user said." },
    tags: { type: "array", items: { type: "string" } },
    projectId: { type: "string" },
    project: PROJECT_NAME,
    ...SERIES_CADENCE_SCHEMA,
  },
  required: ["name", "frequency"],
  additionalProperties: false,
} as const;

/** A serie alterada de hoje em diante: o que ficou para tras fica como aconteceu. Os valores sao absolutos. */
export const SERIES_EDIT_SCHEMA = {
  type: "object",
  description: "Changes a series from today on (what already happened stays). Give only what changes; frequency change drops weekdays and monthDay of the old one. An empty location clears it.",
  properties: {
    id: { type: "string", description: "The id of the series (from the series shown in the context of the run)." },
    name: { type: "string" },
    description: { type: "string" },
    location: { type: "string" },
    priority: { type: "string", enum: [...PRIORITIES] },
    tags: { type: "array", items: { type: "string" } },
    ...SERIES_CADENCE_SCHEMA,
  },
  required: ["id"],
  additionalProperties: false,
} as const;

/** Os campos que uma edicao de tarefa muda. */
export const TASK_FIELD_SCHEMA = {
  name: { type: "string" },
  kind: { type: "string", enum: [...HUMAN_KINDS] },
  status: { type: "string", enum: [...HUMAN_STATUSES] },
  priority: { type: "string", enum: [...PRIORITIES] },
  description: { type: "string" },
  location: { type: "string", description: "Where it happens, as the user said. Empty clears the location." },
  startedAt: clearableInstant,
  estimatedFinishAt: clearableInstant,
  finishedAt: clearableInstant,
  tags: { type: "array", items: { type: "string" } },
  longRunning: { type: "boolean" },
  projectId: { type: "string", description: "Move the task to this project of the user." },
} as const;

export const NEW_TASK_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    kind: { type: "string", enum: [...HUMAN_KINDS], description: "meal saves the food with it; sleep can carry the night in sleep." },
    status: { type: "string", enum: [...HUMAN_STATUSES], description: "Omit for a reference task that only marks a time." },
    priority: { type: "string", enum: [...PRIORITIES] },
    longRunning: { type: "boolean" },
    startedAt: instant,
    estimatedFinishAt: instant,
    description: { type: "string" },
    location: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
    projectId: { type: "string" },
    project: PROJECT_NAME,
    subtaskOf: { type: "integer", minimum: 0, description: "Position, in this tasks list, of the main task of this one." },
    foods: { type: "string", description: "In a meal: what was eaten, with quantities, as the user said." },
    foodName: { type: "string", description: "In a meal: the short title of what was eaten." },
    sleep: SLEEP_SCHEMA,
  },
  required: ["name"],
  additionalProperties: false,
} as const;

export const NEW_NOTE_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    content: { type: "string", description: "The note, in Markdown." },
    tags: { type: "array", items: { type: "string" } },
    projectId: { type: "string" },
    project: PROJECT_NAME,
    taskIndex: { type: "integer", minimum: 0, description: "Appears in the task at this position of the tasks of this call." },
    taskId: { type: "string", description: "Appears in this task that already exists. Give taskIndex or taskId, not both." },
  },
  required: ["name", "content"],
  additionalProperties: false,
} as const;

export const TASK_EDIT_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    ...TASK_FIELD_SCHEMA,
    project: PROJECT_NAME,
    subtasks: {
      type: "array",
      description: "New subtasks of this task, to do by default.",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          status: { type: "string", enum: [...HUMAN_STATUSES] },
          priority: { type: "string", enum: [...PRIORITIES] },
          startedAt: instant,
          estimatedFinishAt: instant,
          description: { type: "string" },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  required: ["id"],
  additionalProperties: false,
} as const;

export const ARTIFACT_EDIT_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
    projectId: { type: "string" },
    content: { type: "string", description: "The whole new Markdown, only for free text artifacts." },
    sleep: SLEEP_SCHEMA,
    workouts: WORKOUTS_SCHEMA,
    project: PROJECT_NAME,
  },
  required: ["id"],
  additionalProperties: false,
} as const;
