import { sleepDateSchema, sleepWallClockSchema } from "@repo/contracts/schemas";
import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES } from "@repo/domain";
import { z } from "zod";

/**
 * O que o modelo devolve em cada edicao da tela de detalhe (ADR 006). O alvo ja e conhecido, entao nao ha consulta nem
 * candidatos: o `id` e sempre o do alvo (o handler recusa qualquer outro) e `null` e "nao muda". Sao os mesmos formatos
 * dos agentes de edicao do pipeline antigo, sem o campo `query`.
 */

const instant = z.string().nullable();
const kind = z.enum(HUMAN_KINDS);
const status = z.enum(HUMAN_STATUSES);
const priority = z.enum(PRIORITIES);
const id = z.string().min(1);

/** Os dados de uma noite de sono, todos anulaveis: `null` e "nao disse / nao muda" e `0` e um valor (zero despertares). */
const sleepNightFields = {
  date: sleepDateSchema.nullable().default(null),
  trackedSleepTime: z.number().min(0).nullable().default(null),
  score: z.number().min(0).max(100).nullable().default(null),
  bedtime: sleepWallClockSchema.nullable().default(null),
  wakeTime: sleepWallClockSchema.nullable().default(null),
  deepMinutes: z.number().min(0).nullable().default(null),
  lightMinutes: z.number().min(0).nullable().default(null),
  remMinutes: z.number().min(0).nullable().default(null),
  awakeMinutes: z.number().min(0).nullable().default(null),
  restingHeartRateBpm: z.number().positive().nullable().default(null),
  awakenings: z.number().int().min(0).nullable().default(null),
};

/** Os campos da noite, na ordem do schema. */
export const SLEEP_NIGHT_KEYS = [
  "date", "trackedSleepTime", "score", "bedtime", "wakeTime", "deepMinutes", "lightMinutes", "remMinutes",
  "awakeMinutes", "restingHeartRateBpm", "awakenings",
] as const satisfies readonly (keyof typeof sleepNightFields)[];

/** Uma subtarefa nova de uma tarefa que ja existe. O tipo e sempre `common`. */
const newSubtask = z.object({
  name: z.string().min(1),
  status: status.nullable().default(null),
  priority: priority.nullable().default(null),
  startedAt: instant.default(null),
  estimatedFinishAt: instant.default(null),
  description: z.string().nullable().default(null),
});

export const taskEditOutput = z.object({
  edits: z.array(z.object({
    id,
    name: z.string().min(1).nullable(),
    kind: kind.nullable(),
    status: status.nullable(),
    priority: priority.nullable(),
    startedAt: instant,
    estimatedFinishAt: instant,
    finishedAt: instant,
    description: z.string().nullable(),
    /** O lugar novo, como o usuario disse; `""` tira o local da tarefa. */
    location: z.string().nullable().default(null),
    tags: z.array(z.string()).nullable(),
    subtasks: z.array(newSubtask).default([]),
  })),
});

export const artifactEditOutput = z.object({
  edits: z.array(z.object({
    id,
    name: z.string().min(1).nullable(),
    content: z.string().min(1).nullable(),
    tags: z.array(z.string()).nullable(),
  })),
});

export const foodEditOutput = z.object({
  edits: z.array(z.object({
    id,
    name: z.string().min(1).nullable(),
    /** O que foi comido, em texto; o servidor estima de novo itens, totais e receita a partir dele. */
    description: z.string().min(1).nullable(),
    tags: z.array(z.string()).nullable(),
  })),
});

export const sleepEditOutput = z.object({
  edits: z.array(z.object({
    id,
    name: z.string().min(1).nullable(),
    ...sleepNightFields,
    tags: z.array(z.string()).nullable(),
  })),
});

export const WORKOUT_CODES = ["walking", "treadmill", "running", "weightlifting", "free"] as const;

/** A lista de treinos vem COMPLETA (o que fica), nao so o que muda. */
export const trainingEditOutput = z.object({
  edits: z.array(z.object({
    id,
    name: z.string().min(1).nullable(),
    tags: z.array(z.string()).nullable(),
    workouts: z.array(z.object({
      workoutCode: z.enum(WORKOUT_CODES),
      calories: z.number().min(0).nullable(),
      duration: z.number().min(0),
      pace: z.number().min(0).nullable(),
      distance: z.number().min(0).nullable(),
      sets: z.array(z.object({
        exercise: z.string().min(1), repetitions: z.number().min(0), weight: z.number().min(0),
      })).nullable(),
    })).nullable(),
  })),
});

export type TaskEditOutput = z.infer<typeof taskEditOutput>;
export type ArtifactEditOutput = z.infer<typeof artifactEditOutput>;
export type FoodEditOutput = z.infer<typeof foodEditOutput>;
export type SleepEditOutput = z.infer<typeof sleepEditOutput>;
export type TrainingEditOutput = z.infer<typeof trainingEditOutput>;
