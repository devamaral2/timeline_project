import { z } from "zod";

/** Nome da ferramenta (e do schema) da classificacao, o `task_command` de antes. */
export const SPOKEN_COMMAND_TOOL = "task_command";

/**
 * A resposta plana do modelo, exatamente as chaves do schema estrito que o gateway do OpenRouter mandava: toda chave
 * obrigatoria, nenhuma a mais, numeros anulaveis. Sem transformacao nem valor padrao: o schema vira os parametros da
 * ferramenta que o modelo chama.
 */
export const rawSpokenCommandSchema = z
  .object({
    type: z.enum(["common", "food", "training", "sleep"]),
    routineName: z.string(),
    foodInputText: z.string(),
    sleepHours: z.number().nullable(),
    sleepScore: z.number().nullable(),
    workoutKind: z.enum(["walking", "treadmill", "running", "weightlifting", "free"]),
    workoutDurationMinutes: z.number().nullable(),
    workoutCalories: z.number().nullable(),
    workoutDistanceKm: z.number().nullable(),
    startTimeOfDay: z.string(),
    startOffsetMinutes: z.number().nullable(),
    durationMinutes: z.number().nullable(),
    endTimeOfDay: z.string(),
    placeName: z.string(),
  })
  .strict();

export type RawSpokenCommand = z.infer<typeof rawSpokenCommandSchema>;

const workoutSchema = z.discriminatedUnion("workoutCode", [
  z.object({ workoutCode: z.literal("weightlifting"), calories: z.number(), duration: z.number(), sets: z.array(z.never()) }).strict(),
  z
    .object({
      workoutCode: z.enum(["walking", "treadmill", "running"]),
      calories: z.number(),
      duration: z.number(),
      distance: z.number(),
      pace: z.number(),
    })
    .strict(),
  z.object({ workoutCode: z.literal("free"), calories: z.number(), duration: z.number() }).strict(),
]);

/** Os artefatos que uma fala cria junto com a tarefa: o que o `CreateTaskInput` do contrato aceita na criacao. */
const artifactSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("food"), data: z.object({ inputText: z.string() }).strict() }).strict(),
  z
    .object({
      type: z.literal("sleep"),
      data: z.object({ trackedSleepTime: z.number().optional(), score: z.number().optional() }).strict(),
    })
    .strict(),
  z.object({ type: z.literal("training"), data: z.object({ workouts: z.array(workoutSchema) }).strict() }).strict(),
]);

/** A tarefa que a fala descreve: o `CreateTaskInput` que o worker de voz entregava ao caso de uso de criar tarefa. */
export const voiceTaskInputSchema = z
  .object({
    name: z.string().optional(),
    kind: z.enum(["common", "meal", "sleep", "training"]),
    tags: z.array(z.string()),
    artifacts: z.array(artifactSchema).optional(),
  })
  .strict();

/** A janela como foi dita, sempre relativa: o modelo nunca escreve datas. */
export const spokenWindowSchema = z
  .object({
    startTimeOfDay: z.string().optional(),
    startOffsetMinutes: z.number().optional(),
    durationMinutes: z.number().optional(),
    endTimeOfDay: z.string().optional(),
  })
  .strict();

/** A janela resolvida no fuso, em ISO-8601: o `startedAt` e o `estimatedFinishAt` do `CreateTaskInput`. */
export const resolvedScheduleSchema = z
  .object({ startedAt: z.iso.datetime(), estimatedFinishAt: z.iso.datetime().optional() })
  .strict();

/**
 * O que a frase falada virou: tudo que o worker de voz consumia do gateway (a tarefa, a janela, o lugar dito e o
 * modelo), mais a janela ja resolvida contra `now` e a latencia da chamada. So tipos de JSON, para ir ao log da
 * execucao e voltar. A descricao (a frase inteira) e o lugar resolvido no mapa ficam com quem cria a tarefa.
 */
export const voiceCommandSchema = z
  .object({
    action: z.literal("create_task"),
    input: voiceTaskInputSchema,
    spokenWindow: spokenWindowSchema,
    schedule: resolvedScheduleSchema,
    /** O lugar que a frase citou, como foi dito. Quem cria a tarefa procura o endereco no mapa. */
    place: z.string().optional(),
    modelProvider: z.string().optional(),
    modelName: z.string(),
    latencyMs: z.number().int().min(0),
  })
  .strict();

export type VoiceCommand = z.infer<typeof voiceCommandSchema>;
export type VoiceTaskInput = z.infer<typeof voiceTaskInputSchema>;
