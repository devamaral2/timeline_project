import { z } from "zod";
import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES, RECURRENCE_FREQUENCIES, WEEKDAY_CODES, WORKOUT_CODES } from "./vocabulary";

/**
 * `apply_changes`: o lote que o agente grava de uma vez (ADR 0020, 0053). Os campos sao os de `NEW_TASK_SCHEMA` e companhia do
 * `domain-capability` do worker, que o agente tinha antes do MCP; quem valida de verdade e a API, com as mesmas regras do dominio
 * (`POST /api/agent/changes`). Cada objeto e estrito: um campo desconhecido, como "delete", volta ao modelo em vez de passar calado.
 */

const instant = z.string().describe("ISO 8601 date and time with offset, e.g. 2026-12-20T15:00:00-03:00.");
const clearableInstant = z.string().nullable().describe(`${instant.description} null clears it.`);
const tags = z.array(z.string());
const project = z
  .string()
  .describe("The project by NAME: one the user already has (case and accents do not matter) or a new one, created with this same call. Give project or projectId, not both.");

const sleep = z.strictObject({
  date: z.string().optional().describe("The day the person woke up, YYYY-MM-DD."),
  trackedSleepTime: z.number().optional().describe("Total minutes asleep."),
  score: z.number().optional().describe("0 to 100."),
  bedtime: z.string().optional().describe("Local time they went to bed, HH:MM."),
  wakeTime: z.string().optional().describe("Local time they woke up, HH:MM."),
  deepMinutes: z.number().optional(),
  lightMinutes: z.number().optional(),
  remMinutes: z.number().optional(),
  awakeMinutes: z.number().optional(),
  restingHeartRateBpm: z.number().optional(),
  awakenings: z.number().int().optional(),
}).describe("A night of sleep. Only the fields the user said; 0 is a value (zero awakenings).");

const workouts = z
  .array(
    z.strictObject({
      workoutCode: z.enum(WORKOUT_CODES),
      duration: z.number().describe("Minutes."),
      calories: z.number().optional().describe("Calories burned in this workout; omit to keep the ones it had (0 if new)."),
      pace: z.number().optional().describe("min/km. Only walking, treadmill and running."),
      distance: z.number().optional().describe("km. Only walking, treadmill and running."),
      sets: z
        .array(z.strictObject({ exercise: z.string(), repetitions: z.number(), weight: z.number().describe("kg.") }))
        .optional()
        .describe("Only weightlifting."),
    }),
  )
  .describe(
    "Training only. The COMPLETE list of workouts that remains (not only what changes); [] clears them. The server names each workout from its code and sums the calories. A workout in the same position and with the same code keeps its id and, if calories is omitted, its calories.",
  );

const cadence = {
  frequency: z.enum(RECURRENCE_FREQUENCIES),
  interval: z.number().int().min(1).optional().describe("Every N days, weeks, months or years. Omit for 1."),
  weekdays: z.array(z.enum(WEEKDAY_CODES)).optional().describe("Only weekly. Omit for the weekday of the start."),
  monthDay: z.number().int().min(1).max(31).optional().describe("Only monthly and yearly. Omit for the day of the start."),
  month: z.number().int().min(1).max(12).optional().describe("Only yearly. Omit for the month of the start."),
  timeOfDay: z.string().optional().describe("HH:MM, local time. Omit for 09:00."),
  durationMinutes: z.number().int().min(1).optional(),
  startsOn: z.string().optional().describe("YYYY-MM-DD. Omit for today."),
  endsOn: z.string().optional().describe("YYYY-MM-DD, the last day."),
};

const taskFields = {
  name: z.string(),
  kind: z.enum(HUMAN_KINDS),
  status: z.enum(HUMAN_STATUSES),
  priority: z.enum(PRIORITIES),
  description: z.string(),
  location: z.string().describe("Where it happens, as the user said. Empty clears the location."),
  tags,
  longRunning: z.boolean(),
  projectId: z.string(),
};

const newTask = z.strictObject({
  name: z.string(),
  kind: z.enum(HUMAN_KINDS).optional().describe("meal saves the food with it; sleep can carry the night in sleep."),
  status: z.enum(HUMAN_STATUSES).optional().describe("Omit for a reference task that only marks a time."),
  priority: z.enum(PRIORITIES).optional(),
  longRunning: z.boolean().optional(),
  startedAt: instant.optional(),
  estimatedFinishAt: instant.optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  tags: tags.optional(),
  projectId: z.string().optional(),
  project: project.optional(),
  subtaskOf: z.number().int().min(0).optional().describe("Position, in this tasks list, of the main task of this one."),
  foods: z.string().optional().describe("In a meal: what was eaten, with quantities, as the user said."),
  foodName: z.string().optional().describe("In a meal: the short title of what was eaten."),
  sleep: sleep.optional(),
});

const newNote = z.strictObject({
  name: z.string(),
  content: z.string().describe("The note, in Markdown."),
  tags: tags.optional(),
  projectId: z.string().optional(),
  project: project.optional(),
  taskIndex: z.number().int().min(0).optional().describe("Appears in the task at this position of the tasks of this call."),
  taskId: z.string().optional().describe("Appears in this task that already exists. Give taskIndex or taskId, not both."),
});

const taskEdit = z.strictObject({
  id: z.string(),
  ...Object.fromEntries(Object.entries(taskFields).map(([key, schema]) => [key, schema.optional()])),
  startedAt: clearableInstant.optional(),
  estimatedFinishAt: clearableInstant.optional(),
  finishedAt: clearableInstant.optional(),
  project: project.optional(),
  subtasks: z
    .array(
      z.strictObject({
        name: z.string(),
        status: z.enum(HUMAN_STATUSES).optional(),
        priority: z.enum(PRIORITIES).optional(),
        startedAt: instant.optional(),
        estimatedFinishAt: instant.optional(),
        description: z.string().optional(),
      }),
    )
    .optional()
    .describe("New subtasks of this task, to do by default."),
});

const artifactEdit = z.strictObject({
  id: z.string(),
  name: z.string().optional(),
  tags: tags.optional(),
  projectId: z.string().optional(),
  content: z.string().optional().describe("The whole new Markdown, only for free text artifacts."),
  sleep: sleep.optional(),
  workouts: workouts.optional(),
  project: project.optional(),
});

const newSeries = z.strictObject({
  name: z.string(),
  kind: z.enum(HUMAN_KINDS).optional(),
  status: z.enum(HUMAN_STATUSES).optional().describe("Omit for occurrences that only mark a time."),
  priority: z.enum(PRIORITIES).optional(),
  description: z.string().optional(),
  location: z.string().optional().describe("Where it happens, as the user said."),
  tags: tags.optional(),
  projectId: z.string().optional(),
  project: project.optional(),
  ...cadence,
});

const seriesEdit = z.strictObject({
  id: z.string().describe("The id of the series (from the series shown in the context of the run)."),
  name: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  tags: tags.optional(),
  ...Object.fromEntries(Object.entries(cadence).map(([key, schema]) => [key, schema.optional()])),
});

const list = <T extends z.ZodType>(item: T, what: string) => z.array(item).max(50).optional().describe(what);

export const applyChangesShape = {
  tasks: list(newTask, "New tasks, in order."),
  notes: list(newNote, "New notes (Markdown artifacts)."),
  taskEdits: list(taskEdit, "Changes to tasks that exist."),
  artifactEdits: list(artifactEdit, "Changes to artifacts that exist."),
  series: list(newSeries, "New recurring series."),
  seriesEdits: list(seriesEdit, "Changes to existing series."),
};

export const APPLY_CHANGES_DESCRIPTION =
  "Creates and edits several tasks and artifacts in ONE atomic step: either everything is saved or nothing is. Use it whenever the pieces belong together: a meal task (kind meal) is saved with its food already linked (foods = what was eaten, as the user said; foodName = the short title), a note is saved linked to a task (taskIndex = position of a task created in this same call, or taskId = a task that exists). A task with subtaskOf is a subtask of the task at that position. Name the project with project (an existing one or a new one, created in the same step). series creates recurring tasks and seriesEdits changes a series from today on. A note that only holds a YouTube link becomes a transcription request of that video (one video per call). Calling it again with the same key never duplicates anything. There is no way to delete. Give at least one task, note, series or edit.";

export function hasChanges(changes: Record<keyof typeof applyChangesShape, readonly unknown[] | undefined>): boolean {
  return Object.values(changes).some((items) => (items?.length ?? 0) > 0);
}
