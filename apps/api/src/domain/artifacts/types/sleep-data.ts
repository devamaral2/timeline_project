import type { SleepData } from "@repo/contracts";
import { ArtifactValidationError } from "../errors/artifact.errors";

export type { SleepData };

const MINUTE_FIELDS = ["deepMinutes", "lightMinutes", "remMinutes", "awakeMinutes"] as const;
const CLOCK_FIELDS = ["bedtime", "wakeTime"] as const;

/** Um dia civil `AAAA-MM-DD` que existe no calendario. */
function isRealDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseSleepData(data: unknown, schemaVersion: number): SleepData {
  if (schemaVersion !== 1) {
    throw new ArtifactValidationError("Unsupported schema version");
  }
  if (typeof data !== "object" || data === null) {
    throw new ArtifactValidationError("Sleep data must be an object");
  }

  const source = data as Record<string, unknown>;

  if (typeof source.trackedSleepTime !== "number" || !Number.isFinite(source.trackedSleepTime)) {
    throw new ArtifactValidationError("Sleep data requires a numeric trackedSleepTime");
  }
  if (typeof source.score !== "number" || !Number.isFinite(source.score)) {
    throw new ArtifactValidationError("Sleep data requires a numeric score");
  }

  const parsed: SleepData = { trackedSleepTime: source.trackedSleepTime, score: source.score };

  if (source.date !== undefined) {
    if (typeof source.date !== "string" || !isRealDay(source.date)) {
      throw new ArtifactValidationError("Sleep data date must be a real day as YYYY-MM-DD");
    }
    parsed.date = source.date;
  }
  // Os campos da noite so entram quando vieram; um valor presente e invalido recusa o registro inteiro.
  for (const field of CLOCK_FIELDS) {
    const value = source[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw new ArtifactValidationError(`Sleep data ${field} must be a non-empty string`);
    }
    parsed[field] = value;
  }
  for (const field of MINUTE_FIELDS) {
    const value = source[field];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new ArtifactValidationError(`Sleep data ${field} must be a number of minutes >= 0`);
    }
    parsed[field] = value;
  }
  if (source.restingHeartRateBpm !== undefined) {
    const value = source.restingHeartRateBpm;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new ArtifactValidationError("Sleep data restingHeartRateBpm must be a number > 0");
    }
    parsed.restingHeartRateBpm = value;
  }
  if (source.awakenings !== undefined) {
    const value = source.awakenings;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new ArtifactValidationError("Sleep data awakenings must be an integer >= 0");
    }
    parsed.awakenings = value;
  }

  return parsed;
}
