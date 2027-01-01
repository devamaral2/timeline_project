import { DATA_ORIGINS } from "./data-origin";
import { z } from "zod";
import { EXTERNAL_WRITE_STATUSES } from "./external-writes";
import { MODEL_EFFORTS } from "./agent/model.dto";
import {
  MACHINE_ID_PATTERN, MACHINE_MODEL_FAILURES, MACHINE_MODEL_FITS, MACHINE_MODEL_ID_PATTERN, MACHINE_MODEL_STATES, MACHINE_NAME_PATTERN,
  MACHINE_PROGRAM_STATES, MACHINE_PROGRAMS, MACHINE_OSES, MACHINE_REQUEST_ACTIONS, MACHINE_VERSION_PATTERN, MAX_MACHINE_MODEL_BYTES,
  MAX_MACHINE_LINKED_PROJECTS, MAX_MACHINE_MODELS, MAX_MACHINE_NAME, MAX_MACHINE_VERSION,
} from "./machines";
import { MACHINE_FOLDER_NAME_PATTERN, MACHINE_FOLDER_REFUSALS, MAX_MACHINE_FOLDER_NAME, MAX_MACHINE_FOLDER_PATH, MAX_MACHINE_FOLDERS, machineFolderPathValid } from "./machine-folders";
import { MACHINE_ORDER_REFUSALS, MACHINE_TURN_ID_PATTERN } from "./machine-turns";
import { MAX_OLLAMA_RESULTS, MAX_OLLAMA_TAGS, OLLAMA_NAME_PATTERN, OLLAMA_TAG_PATTERN } from "./ollama-models";
import { AGENT_FEATURE_IDS, MAX_PROGRAM_NAME, MAX_PROGRAMS, PROGRAM_NAME } from "./agent-features";
import { MAX_INSTALLED_SKILLS, MAX_SKILL_SOURCE, SKILL_STATES } from "./agent-skills";
import { PERSON_AGENT_ICONS, PERSON_AGENT_KINDS, PERSON_AGENT_ORIGINS } from "./person-agents";
import {
  CUSTOM_MODEL_CONTEXT_RANGE,
  CUSTOM_MODEL_CONTEXT_WINDOW,
  CUSTOM_MODEL_MAX_TOKENS,
  CUSTOM_MODEL_MAX_TOKENS_RANGE,
  CUSTOM_PROVIDER_APIS,
  MAX_CUSTOM_MODEL_TEXT,
  MAX_CUSTOM_PROVIDER_MODELS,
  MAX_CUSTOM_PROVIDER_NAME,
} from "./providers";
import { VAULT_KEY_MAX_LENGTH, VAULT_KEY_MIN_LENGTH, VAULT_KEY_NAMES, VAULT_KEY_STATUSES } from "./vault";
import { artifactViewSchema } from "./artifact-view-schema";
import { customDataSchema, customTypeRefSchema } from "./custom-artifact-schema";

export { artifactViewSchema } from "./artifact-view-schema";
export { CUSTOM_ARTIFACT_ICONS } from "./artifacts/custom-artifact";
export { customArtifactDefinitionSchema, customArtifactIconSchema, customValuesSchema } from "./custom-artifact-schema";

/**
 * Os contratos como esquemas, para os testes de contrato dos clientes. A forma
 * de cada um espelha a interface de mesmo nome; quem valida a entrada da API e
 * o dominio, nao estes esquemas.
 */
const taskActorSchema = z.literal("human");
const humanTaskKindSchema = z.enum(["common", "meal", "sleep", "training"]);
const taskKindSchema = humanTaskKindSchema;
const humanTaskStatusSchema = z.enum(["todo", "reserved", "done", "cancel"]);
const taskSituationSchema = z.enum(["to_review", "reviewed", "bookmarked"]);
const taskStatusSchema = humanTaskStatusSchema;
const taskPrioritySchema = z.enum(["urgent", "high", "medium", "low"]);
const taskArtifactRelationSchema = z.enum(["creates", "updates", "uses", "deletes"]);
export const artifactTypeSchema = z.enum([
  "text", "news", "email_summary", "whatsapp_summary", "youtube_transcript", "food", "sleep", "training", "workout",
  "walking_running", "treadmill", "free_training", "custom", "skill", "agent", "router",
]);
/** Os tipos de texto livre que precisam ser ditos na criacao (sem `type`, o artefato nasce `text`). */
const namedFreeTextTypeSchema = z.enum(["news", "email_summary", "whatsapp_summary", "youtube_transcript"]);
const notificationOffsetsSchema = z.array(z.number());

const textDataSchema = z.object({ body: z.string() }).strict();
const agentFileDataSchema = z.object({ path: z.string(), hash: z.string(), missing: z.boolean(), description: z.string().optional() }).strict();
const sleepMinutesSchema = z.number().finite().min(0);
/**
 * Um dia civil `AAAA-MM-DD` que existe no calendario (2026-02-30 nao existe). A unica definicao da regra: o dominio
 * do artefato e os agentes de chat tambem a usam.
 */
export const sleepDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}, "Expected a real date as YYYY-MM-DD");
/**
 * Um horario de parede `HH:MM`, de 00:00 a 23:59. A unica definicao: serve a leitura e a escrita do artefato, a noite
 * que o Hermes salva e os agentes de chat. (Antes a leitura aceitava qualquer texto nao vazio; nenhuma tela escreve
 * esse campo, so agentes que ja mandavam `HH:MM`.)
 */
export const sleepWallClockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected a time as HH:MM");
/** Os campos da noite que nao sao `trackedSleepTime` e `score`: todos opcionais, para as noites antigas seguirem validas. */
const sleepNightShape = {
  date: sleepDateSchema.optional(),
  bedtime: sleepWallClockSchema.optional(),
  wakeTime: sleepWallClockSchema.optional(),
  deepMinutes: sleepMinutesSchema.optional(),
  lightMinutes: sleepMinutesSchema.optional(),
  remMinutes: sleepMinutesSchema.optional(),
  awakeMinutes: sleepMinutesSchema.optional(),
  restingHeartRateBpm: z.number().finite().positive().optional(),
  awakenings: z.number().int().min(0).optional(),
};
const sleepDataSchema = z.object({ trackedSleepTime: z.number(), score: z.number(), ...sleepNightShape }).strict();
/** A noite anterior da leitura do artefato de Sono: so na leitura (as listas nao a trazem), nunca na escrita. */
const sleepPreviousNightSchema = z.object({ date: sleepDateSchema, data: sleepDataSchema }).strict();
const workoutDataSchema = z.object({
  code: z.enum(["walking", "treadmill", "running", "weightlifting", "free"]),
  category: z.enum(["cardio", "strength", "free"]),
  active: z.boolean(),
}).strict();

const foodItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  portion: z.string(),
  approximateWeightGrams: z.number(),
  caloriesKcal: z.number(),
  macronutrients: z.object({
    carbohydratesGrams: z.number(),
    proteinsGrams: z.number(),
    totalFatGrams: z.number(),
    fiberGrams: z.number(),
  }).strict(),
}).strict();

const foodRecipeSchema = z.object({
  source: z.enum(["user", "model"]),
  servings: z.number().optional(),
  prepTimeMinutes: z.number().optional(),
  ingredients: z.array(z.object({ name: z.string(), quantity: z.string() }).strict()),
  steps: z.array(z.string()),
}).strict();

const foodDataSchema = z.object({
  description: z.string(),
  quantity: z.string().optional(),
  items: z.array(foodItemSchema),
  totals: z.object({
    totalCaloriesKcal: z.number(),
    totalProteinGrams: z.number(),
    totalCarbohydrateGrams: z.number(),
    totalFatGrams: z.number(),
    totalFiberGrams: z.number(),
  }).strict(),
  recipe: foodRecipeSchema.optional(),
  generation: z.object({ status: z.enum(["pending", "completed", "failed"]) }).strict().optional(),
  nutritionSource: z.literal("model-estimate").optional(),
}).strict();

const workoutSetSchema = z.object({
  id: z.string(),
  exercise: z.string(),
  repetitions: z.number().int(),
  weight: z.number(),
}).strict();

const treadmillWorkoutSchema = z.object({
  id: z.string(),
  workoutCode: z.literal("treadmill"),
  workoutName: z.string(),
  calories: z.number(),
  duration: z.number(),
  pace: z.number(),
  distance: z.number(),
}).strict();

const runningWorkoutSchema = treadmillWorkoutSchema.extend({ workoutCode: z.literal("running") });

const walkingWorkoutSchema = treadmillWorkoutSchema.extend({ workoutCode: z.literal("walking") });

const weightliftingWorkoutSchema = z.object({
  id: z.string(),
  workoutCode: z.literal("weightlifting"),
  workoutName: z.string(),
  calories: z.number(),
  duration: z.number(),
  sets: z.array(workoutSetSchema),
}).strict();

const freeWorkoutSchema = z.object({
  id: z.string(),
  workoutCode: z.literal("free"),
  workoutName: z.string(),
  calories: z.number(),
  duration: z.number(),
}).strict();

const workoutSchema = z.discriminatedUnion("workoutCode", [
  walkingWorkoutSchema,
  treadmillWorkoutSchema,
  runningWorkoutSchema,
  weightliftingWorkoutSchema,
  freeWorkoutSchema,
]);

const trainingDataSchema = z.object({
  workouts: z.array(workoutSchema),
  caloriesBurned: z.number(),
}).strict();

const workoutMeasure = z.number().finite().min(0);
const heartRate = z.number().finite().positive();
const trainingEffect = z.number().finite().min(0).max(5);
const instantWithOffset = z.iso.datetime({ offset: true });
const workoutRangeSchema = z.object({ average: workoutMeasure, min: workoutMeasure, max: workoutMeasure }).strict();
const workoutSplitSchema = z.object({
  distanceMeters: z.number().finite().positive(),
  durationSeconds: z.number().finite().positive(),
  heartRateBpm: heartRate.optional(),
  calories: workoutMeasure.optional(),
  cadenceSpm: workoutMeasure.optional(),
}).strict();

const freeTrainingShape = {
  startedAt: instantWithOffset,
  finishedAt: instantWithOffset.optional(),
  durationSeconds: z.number().finite().positive(),
  calories: workoutMeasure.optional(),
  avgHeartRateBpm: heartRate.optional(),
  maxHeartRateBpm: heartRate.optional(),
  minHeartRateBpm: heartRate.optional(),
  hrZoneSeconds: z.array(workoutMeasure).length(6).optional(),
  aerobicTrainingEffect: trainingEffect.optional(),
  anaerobicTrainingEffect: trainingEffect.optional(),
  trainingLoad: workoutMeasure.optional(),
  sourceFile: z.string().min(1).max(200).optional(),
};
const treadmillShape = {
  ...freeTrainingShape,
  distanceMeters: workoutMeasure.optional(),
  avgSpeedKmh: workoutMeasure.optional(),
  maxSpeedKmh: workoutMeasure.optional(),
  cadenceSpm: workoutMeasure.optional(),
  maxCadenceSpm: workoutMeasure.optional(),
  steps: z.number().int().min(0).optional(),
  strideLengthMeters: workoutMeasure.optional(),
  groundContactMs: workoutRangeSchema.optional(),
  verticalOscillationCm: workoutRangeSchema.optional(),
  verticalRatioPercent: workoutRangeSchema.optional(),
  splits: z.array(workoutSplitSchema).max(1000).optional(),
};
const walkingRunningShape = {
  ...treadmillShape,
  activity: z.enum(["walking", "running"]),
  route: z.array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])).max(200).optional(),
};

export const walkingRunningDataSchema = z.object(walkingRunningShape).strict();
export const treadmillDataSchema = z.object(treadmillShape).strict();
export const freeTrainingDataSchema = z.object(freeTrainingShape).strict();
/** O corpo de `POST /api/tasks/workout`: cada tipo recusa os campos que nao sao dele. */
export const workoutSessionInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("walking_running"), ...walkingRunningShape }).strict(),
  z.object({ type: z.literal("treadmill"), ...treadmillShape }).strict(),
  z.object({ type: z.literal("free_training"), ...freeTrainingShape }).strict(),
]);

const recurrenceRuleShape = {
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int(),
  byWeekday: z.number().int().optional(),
  byMonthDay: z.number().int().optional(),
  byMonth: z.number().int().optional(),
  timeOfDay: z.string(),
  durationMinutes: z.number().int().optional(),
  timeZone: z.string(),
  startsOn: z.string(),
  endsOn: z.string().optional(),
};

export const artifactTaskLinkSchema = z.object({
  taskId: z.string(), relation: taskArtifactRelationSchema, name: z.string(), actor: taskActorSchema, kind: taskKindSchema,
  startedAt: z.string().optional(), estimatedFinishAt: z.string().optional(),
  origin: z.enum(DATA_ORIGINS).optional(),
}).strict();

/** O id de um provedor: os conhecidos mais os do catalogo publicado no vault (spec #434). */
export const modelProviderSchema = z.string().min(1).max(64);
const artifactModelSchema = z.object({ provider: modelProviderSchema, model: z.string().min(1).max(200) }).strict();

const artifactBase = {
  id: z.string(), name: z.string(), schemaVersion: z.number().int(), global: z.boolean(), derived: z.boolean(),
  tasks: z.array(artifactTaskLinkSchema).optional(), tags: z.array(z.string()),
  // `lazy`: o esquema do projeto e declarado mais abaixo.
  project: z.lazy(() => projectSchema).optional(),
  revision: z.number().int(), createdAt: z.string(), updatedAt: z.string(),
  model: artifactModelSchema.optional(),
  /** A execucao de agente que criou o artefato; ausente no que uma pessoa ou o servidor criou. */
  createdByRunId: z.string().min(1).max(200).optional(),
  /** Quando a pessoa o salvou em Salvos; ausente, ele nao esta salvo. */
  bookmarkedAt: z.string().optional(),
  /** De onde veio o conteudo (ADR 0082). */
  origin: z.enum(DATA_ORIGINS).optional(),
  /** A tela em JSON (ADR 0074): so no artefato aberto e nos de uma tarefa aberta. */
  view: artifactViewSchema.optional(),
};

/** `PUT /api/artifacts/:artifactId/bookmark` (`SetArtifactBookmarkInput`). */
export const setArtifactBookmarkInputSchema = z.object({ bookmarked: z.boolean() }).strict();

export const artifactSchema = z.discriminatedUnion("type", [
  z.object({ ...artifactBase, type: z.literal("text"), data: textDataSchema }).strict(),
  z.object({ ...artifactBase, type: namedFreeTextTypeSchema, data: textDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("food"), data: foodDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("sleep"), data: sleepDataSchema, previousNight: sleepPreviousNightSchema.nullable().optional() }).strict(),
  z.object({ ...artifactBase, type: z.literal("training"), data: trainingDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("workout"), data: workoutDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("walking_running"), data: walkingRunningDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("treadmill"), data: treadmillDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("free_training"), data: freeTrainingDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("custom"), data: customDataSchema, customType: customTypeRefSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("skill"), data: agentFileDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("agent"), data: agentFileDataSchema }).strict(),
  z.object({ ...artifactBase, type: z.literal("router"), data: textDataSchema }).strict(),
]);

const artifactInputBase = { name: z.string().optional(), tags: z.array(z.string()).optional() };

const createArtifactVariants = <TExtra extends z.ZodRawShape>(shape: TExtra) => {
  const extra = { projectId: z.string().optional(), ...shape };
  return [
  z.object({ ...artifactInputBase, ...extra, type: z.literal("text").optional(), data: textDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, type: namedFreeTextTypeSchema, data: textDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, type: z.literal("food"), data: z.object({ inputText: z.string() }).strict() }).strict(),
  z.object({
    ...artifactInputBase, ...extra, type: z.literal("sleep"),
    data: z.object({ trackedSleepTime: z.number().optional(), score: z.number().optional(), ...sleepNightShape }).strict().optional(),
  }).strict(),
  z.object({ ...artifactInputBase, ...extra, type: z.literal("training"), data: z.object({ workouts: z.array(z.unknown()) }).strict().optional() }).strict(),
  ] as const;
};

const foodCopySchema = z.object({ copyOf: z.string(), quantity: z.string().optional() }).strict();
const createTaskArtifactSchema = z.union([...createArtifactVariants({}), foodCopySchema]);

const artifactDataVariants = <TExtra extends z.ZodRawShape>(extra: TExtra) => [
  z.object({ ...artifactInputBase, ...extra, schemaVersion: z.number().int().optional(), type: z.literal("text"), data: textDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, schemaVersion: z.number().int().optional(), type: namedFreeTextTypeSchema, data: textDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, schemaVersion: z.number().int().optional(), type: z.literal("food"), data: foodDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, schemaVersion: z.number().int().optional(), type: z.literal("sleep"), data: sleepDataSchema }).strict(),
  z.object({ ...artifactInputBase, ...extra, schemaVersion: z.number().int().optional(), type: z.literal("training"), data: trainingDataSchema }).strict(),
] as const;

const updateTaskArtifactSchema = z.union([
  z.object({ ...artifactInputBase, id: z.string(), relation: taskArtifactRelationSchema.optional() }).strict(),
  ...artifactDataVariants({ id: z.string().optional(), relation: taskArtifactRelationSchema.optional() }),
  foodCopySchema,
]);

/**
 * O id de um glifo ou de uma cor do catalogo da marca (`GET /api/projects/mark-catalog`). O contrato nao lista os ids:
 * o catalogo e do servidor, que recusa o que nao esta nele (ADR 0034).
 */
const projectCatalogIdSchema = z.string().min(1);

/** A marca de um projeto (`ProjectMarkDto`): o glifo e o matiz, `null` na neutra. */
const projectMarkShape = { glyph: projectCatalogIdSchema, hue: z.number().int().min(0).max(359).nullable() };

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  personal: z.boolean(),
  ...projectMarkShape,
  glyphChosen: z.boolean(),
  color: projectCatalogIdSchema.optional(),
}).strict();

/** `GET /api/projects/mark-catalog`: o catalogo da marca do projeto (`ProjectMarkCatalogDto`). */
export const projectMarkCatalogSchema = z.object({
  version: z.string().min(1),
  grid: z.number().positive(),
  strokeWidth: z.number().positive(),
  categories: z.array(z.object({ id: z.string(), label: z.string() }).strict()),
  glyphs: z.array(z.object({ id: z.string(), label: z.string(), category: z.string(), paths: z.array(z.string()).min(1) }).strict()),
  colors: z.array(z.object({ id: z.string(), label: z.string(), hue: z.number().int().min(0).max(359).nullable() }).strict()),
}).strict();

/** `POST /api/projects`: o projeto novo. A API tira os espacos das pontas e confere os tamanhos e o repositorio. */
export const createProjectInputSchema = z.object({ name: z.string(), description: z.string().optional(), repository: z.string().optional() }).strict();

const taskRecurrenceSchema = z.object({
  id: z.string(), occurrenceOn: z.string(), detached: z.boolean(), rule: z.object(recurrenceRuleShape).strict(),
}).strict();

export const modelEffortSchema = z.enum(MODEL_EFFORTS);

export const modelSelectionSchema = z.object({
  provider: modelProviderSchema,
  model: z.string().min(1).max(200),
  effort: modelEffortSchema,
  fast: z.boolean().optional(),
  ultracode: z.boolean().optional(),
}).strict();

/**
 * O agendamento da tarefa agendada (`Schedule`). So a forma: o que falta preencher e o que nao vale quem diz, em
 * portugues, e `scheduleProblem` de `@repo/timeline`.
 */
export const scheduleSchema = z.object({
  mode: z.enum(["once", "repeat", "cron"]),
  date: z.string().max(10),
  time: z.string().max(5),
  frequency: z.enum(["hourly", "daily", "weekly", "monthly"]),
  interval: z.number().int(),
  weekdays: z.number().int(),
  monthDay: z.number().int(),
  expression: z.string().max(500),
  timeZone: z.string().max(100),
}).strict();

/** `POST /api/requests/scheduled`. A instrucao tem o teto do texto de um pedido ao assistente. */
export const createScheduledTaskInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(4000),
  projectId: z.string().min(1).max(128).optional(),
  schedule: scheduleSchema,
}).strict();

/** `PUT /api/requests/scheduled/:taskId` (`UpdateScheduledTaskInput`): a tarefa por inteiro ou so o agendamento. */
export const updateScheduledTaskInputSchema = z.union([
  createScheduledTaskInputSchema,
  createScheduledTaskInputSchema.pick({ schedule: true }),
]);

const taskCardShape = {
  id: z.string(), actor: taskActorSchema, kind: taskKindSchema, status: taskStatusSchema.optional(), priority: taskPrioritySchema,
  name: z.string(), description: z.string(), project: projectSchema, location: z.string().optional(), startedAt: z.string().optional(), estimatedFinishAt: z.string().optional(),
  finishedAt: z.string().optional(), longRunning: z.boolean(), notifyOffsetsMinutes: notificationOffsetsSchema,
  tags: z.array(z.string()), artifactTypes: z.array(artifactTypeSchema), parentTaskId: z.string().optional(), recurrence: taskRecurrenceSchema.optional(), revision: z.number().int(),
  createdAt: z.string(), updatedAt: z.string(),
  /** A execucao de agente que criou a tarefa; ausente no que uma pessoa ou o servidor criou. */
  createdByRunId: z.string().min(1).max(200).optional(),
  /** De onde veio o conteudo (ADR 0082). */
  origin: z.enum(DATA_ORIGINS).optional(),
};

export const taskCardSchema = z.object(taskCardShape).strict();

const projectInfoShape = {
  ...projectSchema.shape,
  description: z.string(),
  repository: z.string().nullable(),
  automatic: z.object(projectMarkShape).strict(),
  createdAt: z.string(),
  updatedAt: z.string(),
};

export const projectInfoSchema = z.object(projectInfoShape).strict();

const projectComputersSchema = z.array(z.object({ id: z.string(), name: z.string() }).strict());

/** `GET /api/projects`: cada projeto da lista. */
export const projectSummarySchema = z.object({
  ...projectSchema.shape,
  description: z.string(),
  repository: z.string().nullable(),
  computers: projectComputersSchema,
}).strict();

/** `GET /api/projects/:projectId`: o projeto, o comeco de cada lista e quantos sao ao todo. */
export const projectDetailSchema = z.object({
  ...projectInfoShape,
  computers: projectComputersSchema,
  tasks: z.object({ items: z.array(taskCardSchema), total: z.number().int() }).strict(),
  artifacts: z.object({ items: z.array(artifactSchema), total: z.number().int() }).strict(),
}).strict();

/** `PATCH /api/projects/:projectId`: `null` em `glyph`/`color` volta ao automatico, e em `repository` tira o repositorio. */
export const updateProjectInputSchema = z.object({
  description: z.string().optional(),
  glyph: projectCatalogIdSchema.nullable().optional(),
  color: projectCatalogIdSchema.nullable().optional(),
  repository: z.string().nullable().optional(),
}).strict().refine(
  (input) => Object.values(input).some((value) => value !== undefined),
  { message: "Informe ao menos um campo para atualizar o projeto" },
);

export const agendaPageSchema = z.object({ items: z.array(taskCardSchema), nextCursor: z.string().optional() }).strict();

export const taskSchema = z.object({
  ...taskCardShape,
  artifacts: z.array(z.object({ relation: taskArtifactRelationSchema, fromRecurrence: z.boolean(), artifact: artifactSchema }).strict()),
  subtaskIds: z.array(z.string()),
}).strict();

/**
 * `GET /api/requests/scheduled/:taskId` (`ScheduledTaskDto`). `actor: "agent"` e `kind: "cron"` ficam como constantes de
 * compatibilidade do fio: web e Android decodificam estes campos (a marca do tipo e o rotulo da linha) e a tarefa agendada
 * continua sendo uma tarefa do agente; nao dizem mais nada de `app.db`, onde `actor` deixou de existir (0020).
 */
export const scheduledTaskStatusSchema = z.enum(["awaiting_activation", "preparing", "queued", "running", "completed", "failed"]);
export const scheduledRunStatusSchema = z.enum(["queued", "running", "completed", "failed", "cancelled", "interrupted"]);
export const scheduledTaskSchema = z.object({
  id: z.string(), actor: z.literal("agent"), kind: z.literal("cron"), status: scheduledTaskStatusSchema, priority: z.literal("medium"),
  name: z.string(), description: z.string(), project: projectSchema, finishedAt: z.string().optional(), longRunning: z.literal(false),
  notifyOffsetsMinutes: z.tuple([]), tags: z.tuple([]), artifactTypes: z.array(artifactTypeSchema), revision: z.number().int(),
  createdAt: z.string(), updatedAt: z.string(),
  schedule: scheduleSchema,
  nextRunAt: z.string().optional(),
  /** De onde veio a instrucao (ADR 0082). */
  origin: z.enum(DATA_ORIGINS).optional(),
  runs: z.array(z.object({
    id: z.string(), status: scheduledRunStatusSchema, attempt: z.number().int().min(1),
    startedAt: z.string().optional(), finishedAt: z.string().optional(),
  }).strict()).max(50),
}).strict();

/** `PUT /api/agent-runs/:runId/situation`: a situacao nova. Vale a ultima gravacao. */
export const setTaskSituationInputSchema = z.object({ situation: taskSituationSchema }).strict();

const taskFieldsShape = {
  name: z.string().optional(), description: z.string().optional(),
  priority: taskPrioritySchema.optional(),
  notifyOffsetsMinutes: notificationOffsetsSchema.optional(), tags: z.array(z.string()).optional(), longRunning: z.boolean().optional(),
  parentTaskId: z.string().nullable().optional(), subtaskIds: z.array(z.string()).optional(),
};

const locationSchema = z.string().max(300);

export const createTaskInputSchema = z.object({
  ...taskFieldsShape, projectId: z.string().optional(), location: locationSchema.optional(), kind: humanTaskKindSchema.optional(), status: humanTaskStatusSchema.optional(),
  startedAt: z.string().optional(), estimatedFinishAt: z.string().optional(), finishedAt: z.string().optional(),
  artifacts: z.array(createTaskArtifactSchema).optional(), artifactIds: z.array(z.string()).optional(),
}).strict();

export const updateTaskInputSchema = z.object({
  ...taskFieldsShape, projectId: z.string().nullable().optional(), location: locationSchema.nullable().optional(), taskId: z.string(), expectedRevision: z.number().int(), kind: humanTaskKindSchema.optional(),
  status: humanTaskStatusSchema.nullable().optional(), startedAt: z.string().nullable().optional(),
  estimatedFinishAt: z.string().nullable().optional(), finishedAt: z.string().nullable().optional(),
  artifacts: z.array(updateTaskArtifactSchema).optional(),
}).strict();

/** O teto do markdown de uma pagina lida. O corpo HTTP da rota tem folga sobre ele (escapes do JSON, UTF-8). */
export const DAILY_READING_MARKDOWN_MAX = 300_000;

/** `POST /api/tasks/daily-reading`: uma pagina lida, ja em markdown. */
export const dailyReadingInputSchema = z.object({
  url: z.string().max(2048).regex(/^https?:\/\/\S+$/i),
  title: z.string().trim().min(1).max(300),
  markdown: z.string().max(DAILY_READING_MARKDOWN_MAX).refine((value) => value.trim().length > 0),
  siteName: z.string().trim().max(120).optional(),
  byline: z.string().trim().max(200).optional(),
}).strict();

export const dailyReadingResultSchema = z.object({
  taskId: z.string(), artifactId: z.string(), taskCreated: z.boolean(), artifactCreated: z.boolean(),
}).strict();

/** `POST /api/tasks/daily-reading/whatsapp-summary`: o resumo das conversas do WhatsApp, ja em markdown. */
export const whatsappSummaryInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  markdown: z.string().max(DAILY_READING_MARKDOWN_MAX).refine((value) => value.trim().length > 0),
}).strict();

/**
 * `POST /api/tasks/sleep-night`: a noite que o Hermes leu do relogio. `date` e o dia em que a pessoa acordou; os
 * horarios sao `HH:MM` locais. So o tempo total e a nota sao obrigatorios: o que o relogio nao trouxe fica de fora.
 */
export const sleepNightInputSchema = z.object({
  ...sleepNightShape,
  date: sleepDateSchema,
  trackedSleepTime: sleepMinutesSchema,
  score: z.number().finite().min(0).max(100),
}).strict();

export const workoutSessionResultSchema = z.object({
  artifactId: z.string(), taskId: z.string(), artifactCreated: z.boolean(), taskCreated: z.boolean(),
}).strict();

export const sleepNightResultSchema = z.object({
  taskId: z.string(), artifactId: z.string(), taskCreated: z.boolean(), artifactCreated: z.boolean(),
}).strict();

/** `POST /api/tasks/transcription-requests`: o link de um video do YouTube a transcrever. */
export const transcriptionRequestInputSchema = z.object({
  url: z.string().max(2048).regex(/^https?:\/\/\S+$/i),
}).strict();

export const transcriptionRequestResultSchema = z.object({
  requestId: z.string(), taskId: z.string(), artifactId: z.string(), created: z.boolean(),
}).strict();

/** O servico local de transcricao (`/api/transcription-worker/*`). */
export const transcriptionStageSchema = z.enum(["metadata", "download", "transcription", "speakers", "comments"]);
export const transcriptionFailureCodeSchema = z.enum(["too_large", "private", "unavailable", "no_audio", "failed"]);

export const transcriptionReservationSchema = z.object({
  requestId: z.string(), url: z.string(), leaseToken: z.string(), leaseExpiresAt: z.string(),
}).strict();

export const transcriptionLeaseInputSchema = z.object({
  requestId: z.string(), leaseToken: z.string(), stage: transcriptionStageSchema, percent: z.number().min(0).max(100),
}).strict();

export const transcriptionLeaseResultSchema = z.object({ leaseExpiresAt: z.string() }).strict();

const seconds = z.number().min(0);
export const transcriptionResultSchema = z.object({
  video: z.object({
    title: z.string(), channel: z.string(), durationSeconds: seconds, description: z.string(),
    chapters: z.array(z.object({ startSeconds: seconds, title: z.string() }).strict()),
  }).strict(),
  source: z.enum(["subtitles", "whisper"]),
  segments: z.array(z.object({ startSeconds: seconds, endSeconds: seconds, speaker: z.string(), text: z.string() }).strict()),
  hotMoments: z.array(z.object({ startSeconds: seconds, endSeconds: seconds, score: z.number().min(0).max(1) }).strict()),
  comments: z.array(z.object({
    author: z.string(), text: z.string(), likes: z.number().int().min(0), publishedAt: z.string(),
  }).strict()).max(50),
}).strict();

export const transcriptionDeliveryInputSchema = z.discriminatedUnion("outcome", [
  z.object({ requestId: z.string(), leaseToken: z.string(), outcome: z.literal("completed"), result: transcriptionResultSchema }).strict(),
  z.object({ requestId: z.string(), leaseToken: z.string(), outcome: z.literal("failed"), code: transcriptionFailureCodeSchema }).strict(),
]);

export const transcriptionDeliveryResultSchema = z.discriminatedUnion("status", [
  z.object({ requestId: z.string(), status: z.literal("running") }).strict(),
  z.object({ requestId: z.string(), status: z.literal("failed"), code: transcriptionFailureCodeSchema }).strict(),
]);

/** O relato de deploy do pipeline local (`/api/deploy-report/*`, ADR 0031). */
const deployInstant = z.iso.datetime({ offset: true });
export const deployStepStateSchema = z.enum(["pending", "running", "passed", "failed", "stopped", "warning", "skipped"]);
export const deployRunStatusSchema = z.enum(["running", "completed", "failed", "interrupted"]);
export const deployTriggerSchema = z.enum(["timer", "manual"]);

export const deployStepSchema = z.object({
  id: z.string().min(1), name: z.string().min(1), state: deployStepStateSchema, light: z.boolean(),
  startedAt: deployInstant.nullable(), finishedAt: deployInstant.nullable(), note: z.string().nullable(), logBytes: z.number().int().min(0),
}).strict();

export const deploySessionSchema = z.object({ id: z.string().min(1), title: z.string().min(1), steps: z.array(deployStepSchema) }).strict();

export const deployRunSnapshotSchema = z.object({
  commit: z.string().min(1), message: z.string(), trigger: deployTriggerSchema, startedAt: deployInstant, finishedAt: deployInstant.nullable(),
  status: deployRunStatusSchema, conclusion: z.string().nullable(), sessions: z.array(deploySessionSchema),
}).strict();

export const deployRunReportResultSchema = z.object({ taskId: z.string(), created: z.boolean() }).strict();

export const deployLogChunkInputSchema = z.object({ offset: z.number().int().min(0), bytes: z.number().int().min(1), text: z.string() }).strict();
export const deployLogAppendResultSchema = z.object({ size: z.number().int().min(0) }).strict();
export const deployStepLogChunkSchema = z.object({
  offset: z.number().int().min(0), bytes: z.number().int().min(1), text: z.string(), receivedAt: deployInstant,
}).strict();
export const deployStepLogReadSchema = z.object({
  chunks: z.array(deployStepLogChunkSchema), nextOffset: z.number().int().min(0), cut: z.boolean(), running: z.boolean(), removed: z.boolean(),
}).strict();

/** Os tetos do relato do chat local (`PUT /api/requests/local/:sessionId`, ADR 0032): acima deles o corpo e recusado (400). */
export const LOCAL_CHAT_LIMITS = {
  turnsPerReport: 8,
  messageChars: 20_000,
  answerChars: 60_000,
  traceItems: 200,
  toolChars: 100,
  summaryChars: 500,
  titleChars: 120,
  modelChars: 200,
  effortChars: 32,
} as const;

/** Os programas da maquina da pessoa (`LocalProgram`). */
export const LOCAL_PROGRAMS = ["claude", "opencode", "codex", "local-model"] as const;
export const localProgramSchema = z.enum(LOCAL_PROGRAMS);
/** `LocalResponderDto`. */
const localResponderSchema = z.object({ program: localProgramSchema, model: z.string().optional() }).strict();

/** O id da sessao no programa (e o do turno): o que cabe num caminho de URL, sem barra. */
export const LOCAL_CHAT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export const localChatTurnStatusSchema = z.enum(["preparing", "running", "waiting", "completed", "failed", "cancelled", "interrupted"]);

const localChatCount = z.number().int().min(0);

export const localChatTurnReportSchema = z.object({
  id: z.string().regex(LOCAL_CHAT_ID_PATTERN),
  message: z.string().min(1).max(LOCAL_CHAT_LIMITS.messageChars),
  status: localChatTurnStatusSchema,
  answer: z.string().max(LOCAL_CHAT_LIMITS.answerChars).optional(),
  trace: z.array(z.object({
    tool: z.string().min(1).max(LOCAL_CHAT_LIMITS.toolChars), summary: z.string().max(LOCAL_CHAT_LIMITS.summaryChars).optional(),
  }).strict()).max(LOCAL_CHAT_LIMITS.traceItems).optional(),
  model: z.string().min(1).max(LOCAL_CHAT_LIMITS.modelChars).optional(),
  effort: z.string().min(1).max(LOCAL_CHAT_LIMITS.effortChars).optional(),
  usage: z.object({ inputTokens: localChatCount.optional(), outputTokens: localChatCount.optional(), costUsd: z.number().min(0).optional() }).strict().optional(),
  startedAt: deployInstant.optional(),
  finishedAt: deployInstant.optional(),
}).strict();

export const localChatReportSchema = z.object({
  program: localProgramSchema,
  projectId: z.string().min(1).optional(),
  machineId: z.string().regex(MACHINE_ID_PATTERN).optional(),
  title: z.string().max(LOCAL_CHAT_LIMITS.titleChars).optional(),
  turns: z.array(localChatTurnReportSchema).min(1).max(LOCAL_CHAT_LIMITS.turnsPerReport),
}).strict().superRefine((report, context) => {
  // O computador que guarda o historico e coisa do modelo do computador: os outros programas nao o dizem (ADR 0093).
  if (report.program !== "local-model") {
    if (report.machineId !== undefined) context.addIssue({ code: "custom", path: ["machineId"], message: "only a local model names its computer" });
    return;
  }
  if (report.machineId === undefined) context.addIssue({ code: "custom", path: ["machineId"], message: "machineId is required for a local model" });
  // O modelo do computador nao tem outro nome: sem ele, a conversa nao teria como ser chamada na tela.
  report.turns.forEach((turn, index) => {
    if (!turn.model) context.addIssue({ code: "custom", path: ["turns", index, "model"], message: "model is required for a local model" });
  });
});

export const localChatReportResultSchema = z.object({
  taskId: z.string(), created: z.boolean(), turns: z.array(z.object({ id: z.string(), status: localChatTurnStatusSchema }).strict()),
}).strict();

/** `POST /api/artifacts`: o artefato e as tarefas em que ele ja nasce aparecendo. */
export const createArtifactRequestSchema = z.union(createArtifactVariants({ taskIds: z.array(z.string()).optional() }));

export const createArtifactResponseSchema = z.object({ artifactId: z.string() }).strict();

const updateArtifactBase = {
  expectedRevision: z.number().int(), ...artifactInputBase, taskIds: z.array(z.string()).optional(),
  projectId: z.string().nullable().optional(),
};

/** `PATCH /api/artifacts/:artifactId`: com `type`, o `data` e o novo conteudo inteiro. */
export const updateArtifactRequestSchema = z.union([
  z.object(updateArtifactBase).strict(),
  ...artifactDataVariants({
    expectedRevision: z.number().int(), taskIds: z.array(z.string()).optional(), projectId: z.string().nullable().optional(),
  }),
]);

export const tagSuggestionSchema = z.object({ id: z.string(), name: z.string() }).strict();

export const placeSuggestionSchema = z.object({ name: z.string(), address: z.string(), label: z.string() }).strict();

/** Conexoes do Composio (`/api/ai/connections`): o servico do catalogo e a conta do usuario ligada a ele. */
export const composioToolkitSchema = z.object({
  slug: z.string(), name: z.string(), logo: z.string().nullable(), description: z.string().nullable(),
}).strict();

export const composioConnectionSchema = z.object({
  id: z.string(),
  toolkit: composioToolkitSchema,
  status: z.enum(["ACTIVE", "EXPIRED", "FAILED", "INACTIVE"]),
  alias: z.string().nullable(),
  createdAt: z.string(),
}).strict();

export const composioConnectionsSchema = z.object({
  configured: z.boolean(), connections: z.array(composioConnectionSchema),
}).strict();

/** Os valores de `credentials`, por nome de campo do Composio (`generic_api_key`, `subdomain`, `your-domain`). */
const composioCredentialsSchema = z.record(z.string().regex(/^[\w.-]{1,100}$/), z.string().max(4000))
  .refine((fields) => Object.keys(fields).length >= 1 && Object.keys(fields).length <= 20, "credentials precisa ter de 1 a 20 campos");

export const startComposioConnectionInputSchema = z.object({
  toolkit: z.string().trim().min(1).max(100).regex(/^[a-z0-9_-]+$/i),
  callbackUrl: z.string().url().max(2000).refine((value) => /^https?:\/\//i.test(value), "callbackUrl precisa ser http(s)").optional(),
  credentials: composioCredentialsSchema.optional(),
}).strict();

export const composioKeyFieldSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  required: z.boolean(),
  secret: z.boolean(),
  defaultValue: z.string().nullable(),
}).strict();

export const composioKeyFormSchema = z.object({
  fields: z.array(composioKeyFieldSchema).min(1), helpUrl: z.string().nullable(),
}).strict();

export const startComposioConnectionResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("login"), redirectUrl: z.string() }).strict(),
  z.object({ kind: z.literal("key"), form: composioKeyFormSchema }).strict(),
  z.object({ kind: z.literal("connected") }).strict(),
]);

export const composioToolAccessSchema = z.enum(["read", "write", "send"]);

export const composioToolkitDocLinksSchema = z.object({
  composioMcpUrl: z.string(),
  composioToolkitUrl: z.string(),
  serviceAppUrl: z.string().nullable(),
}).strict();

export const composioToolParamSchema = z.object({
  name: z.string(),
  type: z.string(),
  required: z.boolean(),
  description: z.string().nullable(),
}).strict();

export const composioToolSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  access: composioToolAccessSchema,
  enabledInChat: z.boolean(),
  params: z.array(composioToolParamSchema),
}).strict();

export const composioToolkitGuideCapabilitySchema = z.object({
  group: z.string(),
  access: composioToolAccessSchema,
  accessNote: z.string().nullable().optional(),
  items: z.array(z.string()),
}).strict();

export const composioToolkitGuideExampleSchema = z.object({
  command: z.string().nullable(),
  prompt: z.string(),
}).strict();

export const composioToolkitGuideContentSchema = z.object({
  overview: z.string(),
  capabilities: z.array(composioToolkitGuideCapabilitySchema),
  examples: z.array(composioToolkitGuideExampleSchema),
  caveats: z.array(z.string()),
  officialMcpDocUrl: z.string(),
}).strict();

export const composioToolkitGuideStateSchema = z.object({
  status: z.enum(["generating", "ready", "failed", "unavailable"]),
  content: composioToolkitGuideContentSchema.nullable(),
  toolCount: z.number().int().nullable(),
  generatedAt: z.string().nullable(),
  error: z.string().nullable(),
  refreshAvailableAt: z.string().nullable(),
}).strict();

export const composioToolkitChatSupportSchema = z.object({
  status: z.enum(["enabled", "planned"]),
  command: z.string().nullable(),
  label: z.string(),
}).strict();

export const composioToolkitDetailSchema = z.object({
  slug: z.string(),
  name: z.string(),
  logo: z.string().nullable(),
  description: z.string().nullable(),
  categories: z.array(z.string()),
  authSchemes: z.array(z.string()),
  toolsCount: z.number().int().nullable(),
  docs: composioToolkitDocLinksSchema,
  keyForm: composioKeyFormSchema.nullable(),
  accounts: z.array(composioConnectionSchema),
  chatSupport: composioToolkitChatSupportSchema,
  tools: z.array(composioToolSchema),
  guide: composioToolkitGuideStateSchema,
}).strict();

export const recurrenceSchema = z.object({
  ...recurrenceRuleShape, id: z.string(), template: z.record(z.string(), z.unknown()), revision: z.number().int(),
  createdAt: z.string(), updatedAt: z.string(),
  origin: z.enum(DATA_ORIGINS).optional(),
}).strict();

/** O que cada ocorrencia copia: a tarefa sem a janela, que vem da regra. */
const recurrenceTemplateSchema = createTaskInputSchema.omit({
  startedAt: true, estimatedFinishAt: true, finishedAt: true, longRunning: true,
  subtaskIds: true,
});

/** `POST /api/recurrences`: a regra e o que cada ocorrencia copia. */
export const createRecurrenceInputSchema = z.object({ ...recurrenceRuleShape, template: recurrenceTemplateSchema }).strict();

/** `PATCH /api/recurrences/:recurrenceId`: so o que muda; `template` troca o template inteiro. */
export const updateRecurrenceInputSchema = z.object(recurrenceRuleShape).partial().extend({
  recurrenceId: z.string(), expectedRevision: z.number().int(), template: recurrenceTemplateSchema.optional(),
}).strict();

const agentTraceFieldSchema = z.object({ label: z.string(), value: z.string() }).strict();

export const cacheTtlKindSchema = z.enum(["guaranteed", "estimated", "provider_managed"]);

export const turnCacheSummarySchema = z.object({
  rounds: z.number().int().min(1),
  inputTokens: z.number().int().min(0),
  uncachedInputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  cacheWrite1hTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  hitRate: z.number().min(0).max(1).optional(),
  costUsd: z.number().min(0),
  savingsUsd: z.number().finite().optional(),
  readSavingsUsd: z.number().min(0).optional(),
  writePremiumUsd: z.number().min(0).optional(),
  ttlSeconds: z.number().int().min(1).optional(),
  expiresAt: z.string().optional(),
  ttlKind: cacheTtlKindSchema.optional(),
}).strict();

export const agentTraceSchema = z.object({
  route: z.enum(["steps", "model", "local"]),
  local: localResponderSchema.optional(),
  status: z.enum(["running", "done", "failed"]),
  startedAt: z.string().optional(),
  durationMs: z.number().optional(),
  fields: z.array(agentTraceFieldSchema),
  entries: z.array(z.object({
    id: z.string(),
    kind: z.enum(["request", "routing", "thought", "agent", "tool", "message", "round", "compaction", "external_write", "answer"]),
    label: z.string(),
    source: z.string().optional(),
    summary: z.string().optional(),
    status: z.enum(["pending", "running", "done", "failed"]),
    startedAt: z.string().optional(),
    durationMs: z.number().optional(),
    fields: z.array(agentTraceFieldSchema).optional(),
    sections: z.array(z.object({ title: z.string(), text: z.string(), code: z.boolean().optional() }).strict()).optional(),
    raw: z.unknown().optional(),
  }).strict()),
}).strict();

export const claudeCommandsSchema = z.object({
  commands: z.array(z.object({
    name: z.string(),
    description: z.string(),
    argumentHint: z.string(),
    aliases: z.array(z.string()).optional(),
    source: z.enum(["builtin", "custom"]),
  }).strict()),
}).strict();

/** `GET /api/requests/commands`. */
export const personChatCommandsSchema = z.object({
  commands: z.array(z.object({
    name: z.string().min(1),
    aliases: z.array(z.string()).optional(),
    source: z.enum(["chat", "skill", "mcp"]),
    label: z.string().min(1),
    description: z.string(),
    argumentHint: z.string(),
    agents: z.array(z.object({ id: z.string(), name: z.string(), icon: z.enum(PERSON_AGENT_ICONS) }).strict()),
  }).strict()),
}).strict();

export const freeUsageSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }).strict(),
  z.object({ status: z.literal("limited"), model: z.string(), used: z.number().int().nonnegative(), limit: z.number().int().positive(), remaining: z.number().int().nonnegative() }).strict(),
  z.object({ status: z.literal("unlimited"), model: z.string() }).strict(),
]);

const modelCompanySchema = z.object({
  id: z.string(),
  name: z.string(),
  models: z.array(z.object({
    id: z.string(),
    name: z.string(),
    connections: z.array(z.object({
      provider: modelProviderSchema,
      name: z.string(),
      model: z.string(),
      efforts: z.array(modelEffortSchema),
      fast: z.boolean(),
      ultracode: z.boolean(),
      providerDefault: z.literal(true).optional(),
    }).strict()),
  }).strict()),
}).strict();

export const modelOptionsSchema = z.object({
  companies: z.array(modelCompanySchema),
  default: modelSelectionSchema,
  unavailableDefault: modelSelectionSchema.optional(),
  free: freeUsageSchema.optional(),
}).strict();

/** `RequestQueryResult`: as linhas de uma consulta, limitadas pelo servidor. */
export const requestQueryResultSchema = z.object({
  columns: z.array(z.string()), rows: z.array(z.array(z.unknown())), truncated: z.boolean(),
}).strict();
/** `RequestStatus`: o que a leitura de um pedido devolve; as mesmas palavras que os clientes leem hoje. */
export const requestStatusSchema = z.enum(["queued", "running", "waiting", "completed", "failed", "cancelled", "interrupted"]);
/** `RequestKind`: os tipos que uma execucao de agente tem como pedido na API de pedidos. */
export const requestKindSchema = z.enum(["chat", "request", "cron_run", "save_content", "save_content_with_transcription"]);
const requestStepSchema = z.object({
  id: z.string(),
  agent: z.string(),
  label: z.string(),
  status: requestStatusSchema,
  errorCode: z.string().optional(),
  result: requestQueryResultSchema.optional(),
}).strict();
export const requestEntitySchema = z.object({
  kind: z.enum(["task", "artifact"]),
  id: z.string(),
  name: z.string(),
  artifactType: artifactTypeSchema.optional(),
  operation: z.enum(["create", "update", "delete"]),
  linkedTo: z.array(z.object({ kind: z.enum(["task", "artifact"]), id: z.string() }).strict()),
}).strict();
export const requestEditEntityTypeSchema = z.enum([
  "task", "artifact", "food_artifact", "sleep_artifact", "training_artifact", "skill_artifact", "agent_artifact",
]);
const requestRouteSchema = z.enum(["steps", "model", "voice", "food", "local"]);
const requestErrorCodeSchema = z.enum([
  "invalid_input", "forbidden", "limit_reached", "sensitive_data", "prompt_injection", "conflict", "unavailable", "cancelled",
  "model_key_missing", "model_key_refused", "model_retired", "model_no_credit", "model_no_room", "free_limit_reached", "free_step_limit", "free_unavailable", "admin_only_model", "internal",
]);

/** O agente da pessoa como um turno o mostra (`TurnAgentDto`). */
const turnAgentSchema = z.object({ id: z.string(), name: z.string(), icon: z.enum(PERSON_AGENT_ICONS) }).strict();
/** Uma opcao da pergunta do Roteador (`TurnOptionDto`); sem `agent`, quem atende e a Conversa. */
export const turnOptionSchema = z.object({ id: z.string().min(1), text: z.string().min(1), agent: turnAgentSchema.optional() }).strict();
/** A opcao tocada (`AnswerToInput`): a execucao que perguntou e o id da opcao. */
export const answerToSchema = z.object({ runId: z.string().min(1).max(128), optionId: z.string().min(1).max(8) }).strict();

/** Um turno da conversa (`RequestTurnDto`). */
const requestScheduledTaskSchema = z.object({ id: z.string(), name: z.string(), awaitingActivation: z.boolean() }).strict();

const requestTurnSchema = z.object({
  id: z.string(),
  runId: z.string().optional(),
  route: requestRouteSchema,
  status: requestStatusSchema,
  text: z.string(),
  createdAt: z.string(),
  finishedAt: z.string().optional(),
  steps: z.array(requestStepSchema),
  entities: z.array(requestEntitySchema),
  scheduledTasks: z.array(requestScheduledTaskSchema).optional(),
  message: z.string().optional(),
  draft: z.string().optional(),
  errorCode: requestErrorCodeSchema.optional(),
  progress: z.string().optional(),
  trace: agentTraceSchema.optional(),
  answeredBy: z.object({ provider: modelProviderSchema, model: z.string().optional(), effort: modelEffortSchema.optional() }).strict().optional(),
  agent: turnAgentSchema.optional(),
  options: z.array(turnOptionSchema).optional(),
  answerTo: answerToSchema.optional(),
  continuation: z.literal(true).optional(),
  cache: turnCacheSummarySchema.optional(),
}).strict();

export const requestSchema = z.object({
  id: z.string(),
  kind: requestKindSchema,
  route: requestRouteSchema,
  status: requestStatusSchema,
  title: z.string(),
  project: projectSchema,
  situation: taskSituationSchema.optional(),
  sessionId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  text: z.string().optional(),
  steps: z.array(requestStepSchema),
  entities: z.array(requestEntitySchema),
  scheduledTasks: z.array(requestScheduledTaskSchema).optional(),
  message: z.string().optional(),
  draft: z.string().optional(),
  errorCode: requestErrorCodeSchema.optional(),
  progress: z.string().optional(),
  trace: agentTraceSchema.optional(),
  options: z.array(turnOptionSchema).optional(),
  cache: turnCacheSummarySchema.optional(),
  model: modelSelectionSchema.optional(),
  turnId: z.string().optional(),
  localSessionId: z.string().optional(),
  localMachine: z.object({ id: z.string().regex(MACHINE_ID_PATTERN), name: z.string(), online: z.boolean() }).strict().optional(),
  local: localResponderSchema.optional(),
  skipReview: z.boolean().optional(),
  bookmarked: z.boolean().optional(),
  turns: z.array(requestTurnSchema).optional(),
}).strict();

const agentRunStatusSchema = z.enum(["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled"]);

/**
 * `AgentRunMeta`: o que a execucao guarda alem do pedido. Tipado, nao livre: as chaves conhecidas, todas opcionais. Uma
 * chave que o contrato ainda nao conhece e ignorada na leitura (nao e recusada), para os metadados crescerem por tipo de
 * execucao sem quebrar quem le; um valor de tipo errado numa chave conhecida e recusado.
 */
export const agentRunMetaSchema = z.object({
  title: z.string().optional(),
  situation: taskSituationSchema.optional(),
  url: z.string().optional(),
  scheduledTaskId: z.string().optional(),
  attempt: z.number().int().min(0).optional(),
  /** A pergunta em que a execucao parou (ADR 0046), com as opcoes da do Roteador; o id da chamada do agente fica no banco. */
  askUser: z.object({ question: z.string(), options: z.array(turnOptionSchema).optional() }).optional(),
  /** No turno da conversa local, o programa da maquina que respondeu. */
  program: localProgramSchema.optional(),
});

/** `AgentRunDto`. */
export const agentRunSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: agentRunStatusSchema,
  prompt: z.string(),
  projectId: z.string().nullable(),
  result: z.unknown(),
  error: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  phase: z.string().nullable(),
  conversationId: z.string().nullable(),
  threadId: z.string(),
  meta: agentRunMetaSchema,
}).strict();

/** `GET /api/agent-runs/:runId` (`AgentRunDetailDto`). */
export const agentRunDetailSchema = z.object({
  ...agentRunSchema.shape,
  project: projectSchema.nullable(),
  tasks: z.array(taskCardSchema),
  artifacts: z.array(artifactSchema),
}).strict();

/** `POST /api/agent-runs` (`CreateAgentRunInput`). */
export const createAgentRunInputSchema = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  projectId: z.string().min(1).max(128).optional(),
  conversationId: z.string().min(1).max(128).optional(),
  threadId: z.string().min(1).max(128).optional(),
}).strict();

const threadSituationSchema = z.enum(["awaiting_review", "reserved", "routines", "finished"]);
const threadKindSchema = z.enum(["chat", "local", "run", "routine"]);

/** `ThreadLastRunDto`. */
export const threadLastRunSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: agentRunStatusSchema,
  phase: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
}).strict();

/** `ThreadScheduleDto`. */
export const threadScheduleSchema = z.object({
  mode: z.enum(["once", "repeat", "cron"]),
  nextRunAt: z.string().nullable(),
  awaitingActivation: z.boolean(),
}).strict();

/** `ThreadScheduleDetailDto`. */
export const threadScheduleDetailSchema = z.object({
  ...threadScheduleSchema.shape,
  rule: scheduleSchema,
  description: z.string(),
  agentName: z.string(),
}).strict();

/** `ThreadDto`. */
export const threadSchema = z.object({
  id: z.string(),
  kind: threadKindSchema,
  title: z.string().nullable(),
  projectId: z.string(),
  situation: threadSituationSchema,
  schedule: threadScheduleSchema.nullable(),
  local: localResponderSchema.optional(),
  status: agentRunStatusSchema.nullable(),
  phase: z.string().nullable(),
  lastRun: threadLastRunSchema.nullable(),
  runCount: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
}).strict();

/** `GET /api/threads/:threadId` (`ThreadDetailDto`). */
export const threadDetailSchema = z.object({
  ...threadSchema.shape,
  schedule: threadScheduleDetailSchema.nullable(),
  runs: z.array(agentRunSchema),
}).strict();

/** `GET /api/threads` (`ThreadPageDto`). */
export const threadPageSchema = z.object({
  items: z.array(threadSchema),
  nextCursor: z.string().nullable(),
}).strict();

/** `PUT /api/threads/:threadId/situation` (`SetThreadSituationInput`). `routines` e do servidor; `null` nao existe mais. */
export const setThreadSituationInputSchema = z.object({
  situation: z.enum(["awaiting_review", "reserved", "finished"]),
}).strict();

/** `AgentRunUpdateDto`. */
export const agentRunUpdateSchema = z.object({
  seq: z.number().int().min(1),
  type: z.string().min(1),
  at: z.string(),
  data: z.unknown(),
}).strict();

/** `GET /api/agent-runs/:runId/updates` (`AgentRunUpdatesPageDto`). */
export const agentRunUpdatesPageSchema = z.object({
  items: z.array(agentRunUpdateSchema),
  cursor: z.number().int().min(0),
  finished: z.boolean(),
}).strict();

/** `POST /api/agent-runs/:runId/cancel` (`CancelAgentRunResultDto`). */
export const cancelAgentRunResultSchema = z.object({
  outcome: z.enum(["cancelled", "requested", "finished"]),
  maxLatencyMs: z.number().int().min(0),
}).strict();

export const contractSchemas = {
  agentRun: agentRunSchema,
  agentRunMeta: agentRunMetaSchema,
  agentRunDetail: agentRunDetailSchema,
  createAgentRunInput: createAgentRunInputSchema,
  agentRunUpdate: agentRunUpdateSchema,
  agentRunUpdatesPage: agentRunUpdatesPageSchema,
  cancelAgentRunResult: cancelAgentRunResultSchema,
  thread: threadSchema,
  threadDetail: threadDetailSchema,
  threadPage: threadPageSchema,
  setThreadSituationInput: setThreadSituationInputSchema,
  modelOptions: modelOptionsSchema,
  freeUsage: freeUsageSchema,
  agendaPage: agendaPageSchema,
  project: projectSchema,
  projectInfo: projectInfoSchema,
  projectDetail: projectDetailSchema,
  updateProjectInput: updateProjectInputSchema,
  taskCard: taskCardSchema,
  task: taskSchema,
  setTaskSituationInput: setTaskSituationInputSchema,
  createTaskInput: createTaskInputSchema,
  updateTaskInput: updateTaskInputSchema,
  createScheduledTaskInput: createScheduledTaskInputSchema,
  updateScheduledTaskInput: updateScheduledTaskInputSchema,
  scheduledTask: scheduledTaskSchema,
  artifact: artifactSchema,
  createArtifactRequest: createArtifactRequestSchema,
  createArtifactResponse: createArtifactResponseSchema,
  updateArtifactRequest: updateArtifactRequestSchema,
  tagSuggestion: tagSuggestionSchema,
  placeSuggestion: placeSuggestionSchema,
  composioToolkit: composioToolkitSchema,
  composioToolkitDetail: composioToolkitDetailSchema,
  composioToolkitGuideState: composioToolkitGuideStateSchema,
  composioConnection: composioConnectionSchema,
  composioConnections: composioConnectionsSchema,
  startComposioConnectionInput: startComposioConnectionInputSchema,
  startComposioConnectionResult: startComposioConnectionResultSchema,
  recurrence: recurrenceSchema,
  createRecurrenceInput: createRecurrenceInputSchema,
  updateRecurrenceInput: updateRecurrenceInputSchema,
  request: requestSchema,
  requestStatus: requestStatusSchema,
  requestKind: requestKindSchema,
} as const;

/**
 * A chave como a pessoa a cola no vault (ADR 0066). So texto ASCII visivel: ela vai num cabecalho HTTP. O corpo nao aceita
 * mais nada: a pessoa vem do auth e o endereco do servico e do codigo.
 */
export const saveVaultKeyInputSchema = z
  .object({ value: z.string().trim().min(VAULT_KEY_MIN_LENGTH).max(VAULT_KEY_MAX_LENGTH).regex(/^[\x21-\x7e]+$/) })
  .strict();

const vaultKeySchema = z
  .object({
    lastFour: z.string().nullable(),
    status: z.enum(VAULT_KEY_STATUSES),
    checkFailed: z.boolean(),
    savedAt: z.string(),
    checkedAt: z.string().nullable(),
  })
  .strict();

export const vaultEntrySchema = z
  .object({ name: z.enum(VAULT_KEY_NAMES), current: vaultKeySchema.nullable(), candidate: vaultKeySchema.nullable() })
  .strict();

export const vaultSchema = z.object({ ready: z.boolean(), keys: z.array(vaultEntrySchema) }).strict();

/** O que o `PUT` devolve: o nome e de um servico ou o id de um provedor do catalogo. */
export const savedVaultEntrySchema = vaultEntrySchema.extend({ name: z.string() });

const providerModelSchema = z
  .object({ id: z.string(), name: z.string(), efforts: z.array(modelEffortSchema) })
  .strict();

/** Texto de uma linha, sem caractere de controle: aparece nas telas e nos textos de erro. */
const plainLine = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);
const customModelId = z.string().trim().min(1).max(MAX_CUSTOM_MODEL_TEXT).regex(/^[\x21-\x7e]+$/);
const customContextWindow = z.number().int().min(CUSTOM_MODEL_CONTEXT_RANGE.min).max(CUSTOM_MODEL_CONTEXT_RANGE.max);
const customMaxTokens = z.number().int().min(CUSTOM_MODEL_MAX_TOKENS_RANGE.min).max(CUSTOM_MODEL_MAX_TOKENS_RANGE.max);

const customProviderModelSchema = z
  .object({ id: z.string(), name: z.string(), reasoning: z.boolean(), images: z.boolean(), contextWindow: z.number(), maxTokens: z.number() })
  .strict();

/** `CustomProviderConfig`: o que a pessoa cadastrou, como o banco e as telas o leem. */
export const customProviderConfigSchema = z
  .object({ baseUrl: z.string(), api: z.enum(CUSTOM_PROVIDER_APIS), authHeader: z.boolean(), models: z.array(customProviderModelSchema) })
  .strict();

/** `CustomProviderDto`. */
export const customProviderSchema = customProviderConfigSchema.extend({ id: z.string(), name: z.string() }).strict();

/** `UpdateCustomProviderInput`, ja com os valores que faltaram: o modelo sem nome usa o id. */
export const updateCustomProviderInputSchema = z
  .object({
    name: plainLine(MAX_CUSTOM_PROVIDER_NAME),
    api: z.enum(CUSTOM_PROVIDER_APIS),
    authHeader: z.boolean().default(false),
    models: z
      .array(
        z
          .object({
            id: customModelId,
            name: plainLine(MAX_CUSTOM_MODEL_TEXT).optional(),
            reasoning: z.boolean().default(false),
            images: z.boolean().default(false),
            contextWindow: customContextWindow.default(CUSTOM_MODEL_CONTEXT_WINDOW),
            maxTokens: customMaxTokens.default(CUSTOM_MODEL_MAX_TOKENS),
          })
          .strict()
          .transform((model) => ({ ...model, name: model.name ?? model.id })),
      )
      .min(1)
      .max(MAX_CUSTOM_PROVIDER_MODELS)
      .refine((models) => new Set(models.map((model) => model.id)).size === models.length, { message: "the model ids must be unique" }),
  })
  .strict();

/** `CreateCustomProviderInput`. O endereco e conferido a parte (`customProviderBaseUrl`), para a recusa ter `code` proprio. */
export const createCustomProviderInputSchema = updateCustomProviderInputSchema.extend({ baseUrl: z.string().max(4_000) }).strict();

export const providersSchema = z
  .object({
    published: z.boolean(),
    ready: z.boolean(),
    providers: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          defaultModel: z.string(),
          models: z.array(providerModelSchema),
          connected: z.boolean(),
          current: vaultKeySchema.nullable(),
          candidate: vaultKeySchema.nullable(),
          custom: customProviderConfigSchema.optional(),
        })
        .strict(),
    ),
  })
  .strict();

export const defaultModelStatusSchema = z.enum(["unset", "ready", "missing_key", "retired"]);

/** `GET`/`PUT /api/ai/default-model`: o modelo padrao da pessoa e o seu estado agora. */
export const defaultModelSchema = z
  .object({ default: modelSelectionSchema.nullable(), status: defaultModelStatusSchema })
  .strict();

export const routerModelSelectionSchema = z.object({ provider: modelProviderSchema, model: z.string().min(1).max(200) }).strict();

/** `GET`/`PUT`/`DELETE /api/ai/router-model`: o modelo do roteador da pessoa e o seu estado agora (#481). */
export const routerModelSchema = z
  .object({
    model: routerModelSelectionSchema.nullable(),
    status: z.enum(["app", "ready", "missing_key", "refused", "retired"]),
    providers: z.array(z.string()),
  })
  .strict();

/** As maquinas da pessoa (`/api/ai/machines`, ticket #526): fechadas, para credencial, caminho e usuario nao terem onde entrar. */
const machineProgramReportSchema = z
  .object({
    program: z.enum(MACHINE_PROGRAMS),
    state: z.enum(MACHINE_PROGRAM_STATES),
    version: z.string().min(1).max(MAX_MACHINE_VERSION).regex(MACHINE_VERSION_PATTERN).nullable(),
  })
  .strict()
  .refine((entry) => entry.state !== "missing" || entry.version === null, { message: "a program that is not installed has no version" });

const machineName = z.string().min(1).max(MAX_MACHINE_NAME).regex(MACHINE_NAME_PATTERN).refine((name) => name === name.trim(), { message: "no spaces at the ends" });

/** Os modelos que a maquina roda (ticket #532): fechados; nem caminho, nem endereco, nem hash tem onde entrar. */
const machineModelShape = {
  id: z.string().regex(MACHINE_MODEL_ID_PATTERN),
  name: machineName,
  company: machineName,
  companyId: z.string().regex(MACHINE_MODEL_ID_PATTERN),
  bytes: z.number().int().min(1).max(MAX_MACHINE_MODEL_BYTES),
  fit: z.enum(MACHINE_MODEL_FITS),
  state: z.enum(MACHINE_MODEL_STATES),
  downloadedBytes: z.number().int().min(0).max(MAX_MACHINE_MODEL_BYTES).nullable(),
  failure: z.enum(MACHINE_MODEL_FAILURES).nullable(),
};
const modelRules = (model: { bytes: number; state: string; downloadedBytes: number | null; failure: string | null }) =>
  (model.state === "downloading" ? model.downloadedBytes !== null && model.downloadedBytes <= model.bytes : model.downloadedBytes === null)
  && (model.failure === null || model.state === (model.failure === "in_use" ? "ready" : "available"));
const MODEL_RULES_MESSAGE = { message: "downloaded bytes only while downloading, and a failure only on the state it is about" };
const uniqueIds = (models: readonly { id: string }[]) => new Set(models.map(({ id }) => id)).size === models.length;

const machineModelReportSchema = z.object(machineModelShape).strict().refine(modelRules, MODEL_RULES_MESSAGE);
const machineRequestIdSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const ramGb = z.number().int().min(1);
const machineModelDtoSchema = z
  .object({
    ...machineModelShape,
    fit: machineModelShape.fit.nullable(),
    description: z.string().min(1).nullable(),
    ramGb,
    request: z.object({ id: machineRequestIdSchema, action: z.enum(MACHINE_REQUEST_ACTIONS), requestedAt: z.string() }).strict().nullable(),
  })
  .strict()
  .refine(modelRules, MODEL_RULES_MESSAGE);

const machineShape = {
  name: machineName,
  os: z.enum(MACHINE_OSES),
  appVersion: z.string().min(1).max(MAX_MACHINE_VERSION).regex(MACHINE_VERSION_PATTERN),
  programs: z
    .array(machineProgramReportSchema)
    .max(MACHINE_PROGRAMS.length)
    .refine((programs) => new Set(programs.map(({ program }) => program)).size === programs.length, { message: "a program is told once" }),
};

export const machineReportSchema = z
  .object({
    ...machineShape,
    models: z.array(machineModelReportSchema).max(MAX_MACHINE_MODELS).refine(uniqueIds, { message: "a model is told once" }),
    handledRequestId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    linkedProjectIds: z.array(z.string().min(1).max(128)).max(MAX_MACHINE_LINKED_PROJECTS).optional(),
  })
  .strict();

export const machineDtoSchema = z
  .object({
    id: z.string().regex(MACHINE_ID_PATTERN),
    ...machineShape,
    models: z.array(machineModelDtoSchema).max(MAX_MACHINE_MODELS).refine(uniqueIds, { message: "a model is told once" }),
    online: z.boolean(),
    lastSeenAt: z.string(),
  })
  .strict();

/** O que o computador baixa: so partes conferidas de um endereco, nunca o endereco (`machineModelUrl` o monta). */
export const machineModelSpecSchema = z
  .object({
    id: machineModelShape.id,
    name: machineName,
    company: machineName,
    companyId: machineModelShape.companyId,
    bytes: machineModelShape.bytes,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    source: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("huggingface"),
          repository: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/),
          revision: z.string().regex(/^[0-9a-f]{40}$/),
          file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/),
        })
        .strict(),
      z.object({ kind: z.literal("ollama"), name: z.string().regex(OLLAMA_NAME_PATTERN), tag: z.string().regex(OLLAMA_TAG_PATTERN) }).strict(),
    ]),
  })
  .strict();

/** Os modelos sugeridos (`local-models.json`), como a API os entrega: so o que a tela mostra. */
const machineCatalogModelSchema = z
  .object({ id: machineModelShape.id, name: machineName, company: machineName, companyId: machineModelShape.companyId, description: z.string().min(1), bytes: machineModelShape.bytes, ramGb })
  .strict();
export const machinesSchema = z
  .object({ machines: z.array(machineDtoSchema), catalog: z.array(machineCatalogModelSchema).max(MAX_MACHINE_MODELS).refine(uniqueIds, { message: "a model is listed once" }) })
  .strict();
export const machineReportResultSchema = z
  .object({
    machine: machineDtoSchema,
    requests: z
      .array(
        z
          .object({ id: machineRequestIdSchema, modelId: z.string().regex(MACHINE_MODEL_ID_PATTERN), action: z.enum(MACHINE_REQUEST_ACTIONS), model: machineModelSpecSchema.nullable() })
          .strict()
          .refine((request) => request.action === "download" || request.model === null, { message: "only a download says what to download" }),
      ),
  })
  .strict();

/** `PUT /api/ai/machines/:machineId/models/:modelId/request`: so a acao; o modelo e um sugerido ou o do proprio computador, nunca um arquivo ou endereco. */
export const machineModelRequestSchema = z.object({ action: z.enum(MACHINE_REQUEST_ACTIONS) }).strict();
export const machineRequestResultSchema = z.object({ machine: machineDtoSchema }).strict();

/** A busca no Ollama (`/api/ai/ollama-models`, ADR 0100). */
export const ollamaSearchSchema = z
  .object({
    models: z
      .array(
        z
          .object({
            name: z.string().regex(OLLAMA_NAME_PATTERN), description: z.string().min(1).nullable(), sizes: z.array(z.string().min(1)),
            capabilities: z.array(z.string().min(1)), downloads: z.number().int().min(0).nullable(),
          })
          .strict(),
      )
      .max(MAX_OLLAMA_RESULTS),
  })
  .strict();
export const ollamaTagsSchema = z
  .object({
    name: z.string().regex(OLLAMA_NAME_PATTERN),
    tags: z.array(z.object({ tag: z.string().regex(OLLAMA_TAG_PATTERN), id: machineModelShape.id, bytes: machineModelShape.bytes, ramGb }).strict()).max(MAX_OLLAMA_TAGS),
  })
  .strict();

/** `POST /api/ai/machines/:machineId/turns` (ADR 0093): a mensagem, de um modelo pronto, a um computador ligado. */
export const machineTurnInputSchema = z
  .object({
    id: z.string().regex(MACHINE_TURN_ID_PATTERN),
    modelId: z.string().regex(MACHINE_MODEL_ID_PATTERN),
    message: z.string().min(1).max(LOCAL_CHAT_LIMITS.messageChars),
    projectId: z.string().min(1).max(128).optional(),
    sessionId: z.string().min(1).max(128).optional(),
    allowSensitive: z.boolean().optional(),
  })
  .strict();
export const machineTurnAcceptedSchema = z.object({ requestId: z.string().min(1), turnId: z.string().regex(MACHINE_TURN_ID_PATTERN), created: z.boolean() }).strict();

/** As pastas do computador (ADR 0102): o caminho e relativo a pasta pessoal, e o corpo fechado nao tem onde levar outro. */
const machineFolderPathSchema = z.string().max(MAX_MACHINE_FOLDER_PATH).refine(machineFolderPathValid, { message: "a path inside the home folder" });
const machineFolderNameSchema = z.string().max(MAX_MACHINE_FOLDER_NAME).regex(MACHINE_FOLDER_NAME_PATTERN);
export const machineFoldersInputSchema = z.object({ path: machineFolderPathSchema }).strict();
export const openMachineFolderInputSchema = z.object({ path: machineFolderPathSchema.min(1), projectId: z.string().min(1).max(128), replace: z.boolean().optional() }).strict();
export const machineFoldersSchema = z
  .object({
    path: machineFolderPathSchema,
    repository: z.boolean(),
    project: projectSchema.nullable(),
    folders: z.array(z.object({ name: machineFolderNameSchema, repository: z.boolean(), project: projectSchema.nullable() }).strict()).max(MAX_MACHINE_FOLDERS),
    truncated: z.boolean(),
  })
  .strict();
export const openedMachineFolderSchema = z.object({ project: projectSchema }).strict();
const linkedProjectIdSchema = z.string().min(1).max(128).nullable();
export const machineFolderAnswerSchema = z.discriminatedUnion("result", [
  z
    .object({
      result: z.literal("folders"),
      repository: z.boolean(),
      projectId: linkedProjectIdSchema,
      folders: z.array(z.object({ name: machineFolderNameSchema, repository: z.boolean(), projectId: linkedProjectIdSchema }).strict()).max(MAX_MACHINE_FOLDERS),
      truncated: z.boolean(),
    })
    .strict(),
  z.object({ result: z.literal("linked") }).strict(),
  z.object({ result: z.literal("refused"), reason: z.enum(MACHINE_FOLDER_REFUSALS) }).strict(),
]);

/** Uma ordem ao app do computador, como cada frame do long poll a leva. */
export const machineOrderSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id: machineRequestIdSchema,
      kind: z.literal("turn"),
      turnId: z.string().regex(MACHINE_TURN_ID_PATTERN),
      sessionId: z.string().regex(LOCAL_CHAT_ID_PATTERN),
      modelId: z.string().regex(MACHINE_MODEL_ID_PATTERN),
      message: z.string().min(1).max(LOCAL_CHAT_LIMITS.messageChars),
      projectId: z.string().min(1).max(128),
      resume: z.boolean(),
    })
    .strict(),
  z.object({ id: machineRequestIdSchema, kind: z.literal("stop"), turnId: z.string().regex(MACHINE_TURN_ID_PATTERN), sessionId: z.string().regex(LOCAL_CHAT_ID_PATTERN) }).strict(),
  z.object({ id: z.string().regex(MACHINE_ID_PATTERN), kind: z.literal("folders"), path: machineFolderPathSchema }).strict(),
  z
    .object({ id: z.string().regex(MACHINE_ID_PATTERN), kind: z.literal("link_folder"), path: machineFolderPathSchema.min(1), projectId: z.string().min(1).max(128), replace: z.boolean() })
    .strict(),
]);
export const machineOrderAcceptanceSchema = z.union([
  z.object({ accepted: z.literal(true) }).strict(),
  z.object({ accepted: z.literal(false), reason: z.enum(MACHINE_ORDER_REFUSALS) }).strict(),
]);

/** Os agentes da pessoa (`/api/ai/agents`). Os limites de texto quem recusa e o dominio, com o `code` de cada um. */
const personAgentIconSchema = z.enum(PERSON_AGENT_ICONS);
const personAgentKindSchema = z.enum(PERSON_AGENT_KINDS);
const personAgentOriginSchema = z.enum(PERSON_AGENT_ORIGINS);
const personAgentAccessSchema = z.enum(["organizador", "researcher", "coder"]);
const personAgentFeaturesSchema = z.array(z.enum(AGENT_FEATURE_IDS));
/** As skills que a pessoa instala (`/api/ai/skills`). */
const skillShape = { name: z.string(), description: z.string(), url: z.string(), onlyWhenAsked: z.boolean(), needsComputer: z.boolean() };
export const installedSkillSchema = z.object({ id: z.string(), source: z.string(), ...skillShape }).strict();
export const availableSkillsSchema = z
  .object({
    source: z.string(),
    commit: z.string(),
    skills: z.array(z.object({ path: z.string(), state: z.enum(SKILL_STATES), ...skillShape }).strict()),
  })
  .strict();
export const installSkillInputSchema = z
  .object({ source: z.string().max(MAX_SKILL_SOURCE), commit: z.string().regex(/^[0-9a-f]{40}$/), path: z.string().max(MAX_SKILL_SOURCE) })
  .strict();
/** O texto de uma skill que a pessoa escreve (ADR 0110). Os limites quem recusa é o domínio, com o `code` de cada um. */
export const skillTextInputSchema = z.object({ name: z.string(), description: z.string(), instructions: z.string() }).strict();
/** Os arquivos que a ficha abre para ler (ADR 0108). */
export const readableFilesSchema = z.object({ files: z.array(z.object({ path: z.string(), content: z.string() }).strict()) }).strict();
export const skillInstallationSchema = z.object({ skill: installedSkillSchema, skippedFiles: z.number().int().nonnegative() }).strict();

const personAgentTemplateShape = {
  name: z.string(),
  icon: personAgentIconSchema,
  when: z.string(),
  how: z.string(),
  access: personAgentAccessSchema.nullable(),
};

export const personAgentSchema = z
  .object({
    id: z.string(),
    kind: personAgentKindSchema,
    origin: personAgentOriginSchema.nullable(),
    ...personAgentTemplateShape,
    features: personAgentFeaturesSchema.nullable(),
    programs: z.array(z.string()).nullable(),
    skills: z.array(z.string()),
    model: modelSelectionSchema.nullable(),
  })
  .strict();

export const personAgentsSchema = z
  .object({
    router: routerModelSchema,
    agents: z.array(personAgentSchema),
    removed: z.array(z.object({ origin: personAgentOriginSchema, kind: personAgentKindSchema, ...personAgentTemplateShape }).strict()),
    examples: z.array(z.object(personAgentTemplateShape).strict()),
    skills: z.array(installedSkillSchema),
  })
  .strict();

export const createPersonAgentInputSchema = z
  .object({
    origin: personAgentOriginSchema.optional(),
    name: z.string(),
    icon: personAgentIconSchema,
    when: z.string().optional(),
    how: z.string().optional(),
    access: personAgentAccessSchema.optional(),
    features: personAgentFeaturesSchema.max(AGENT_FEATURE_IDS.length).nullable().optional(),
    programs: z.array(z.string().max(MAX_PROGRAM_NAME).regex(PROGRAM_NAME)).max(MAX_PROGRAMS).nullable().optional(),
    skills: z.array(z.string().min(1).max(40)).max(MAX_INSTALLED_SKILLS).optional(),
    model: modelSelectionSchema.nullable().optional(),
  })
  .strict();

export const updatePersonAgentInputSchema = createPersonAgentInputSchema.omit({ origin: true }).partial();

/**
 * O corpo de quem libera escritas num repositorio (ADR 0095), ao escolhe-lo ou no "Sempre permitir": `confirmed` diz que a
 * pessoa leu o aviso de repositorio publico.
 */
export const repositoryConfirmationInputSchema = z.object({ confirmed: z.boolean().optional() }).strict();

export const chosenRepositorySchema = z
  .object({ repository: z.string(), public: z.boolean().nullable(), createdAt: z.string() })
  .strict();

export const chosenRepositoriesSchema = z.object({ repositories: z.array(chosenRepositorySchema) }).strict();
/** O pedido de aprovacao de uma escrita num servico externo (`./external-writes`). */
export const externalWriteRequestSchema = z
  .object({
    id: z.string(),
    runId: z.string(),
    threadId: z.string(),
    service: z.string(),
    status: z.enum(EXTERNAL_WRITE_STATUSES),
    readOutside: z.boolean(),
    createdAt: z.string(),
    action: z.string(),
    fields: z.array(z.object({ label: z.string(), value: z.string() }).strict()),
    detail: z.string().optional(),
    alwaysAllow: z.object({ action: z.string(), target: z.string() }).strict().optional(),
  })
  .strict();
export const externalWriteRequestListSchema = z.object({ requests: z.array(externalWriteRequestSchema) }).strict();

export const externalWritePermissionSchema = z
  .object({
    service: z.string(),
    operation: z.string(),
    target: z.string(),
    action: z.string(),
    public: z.boolean().nullable(),
    createdAt: z.string(),
    freeLine: z.boolean(),
  })
  .strict();

export const externalWritePermissionsSchema = z.object({ permissions: z.array(externalWritePermissionSchema) }).strict();
