import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES } from "@repo/domain";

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
  },
  required: ["id"],
  additionalProperties: false,
} as const;
