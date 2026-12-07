import type { FreeTrainingData, TreadmillData, WalkingRunningData } from "@repo/contracts";
import { freeTrainingDataSchema, treadmillDataSchema, walkingRunningDataSchema } from "@repo/contracts/schemas";
import { ArtifactValidationError } from "../errors/artifact.errors";

/** O treino do relogio guardado: o mesmo esquema do contrato vale na gravacao e na leitura. */
function parserOf<T>(label: string, schema: { safeParse(data: unknown): { success: boolean; data?: unknown } }) {
  return (data: unknown, schemaVersion: number): T => {
    if (schemaVersion !== 1) throw new ArtifactValidationError("Unsupported schema version");
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new ArtifactValidationError(`Invalid ${label} data`);
    return parsed.data as T;
  };
}

export const parseWalkingRunningData = parserOf<WalkingRunningData>("walking_running", walkingRunningDataSchema);
export const parseTreadmillData = parserOf<TreadmillData>("treadmill", treadmillDataSchema);
export const parseFreeTrainingData = parserOf<FreeTrainingData>("free_training", freeTrainingDataSchema);
