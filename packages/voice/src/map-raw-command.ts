import type { RawSpokenCommand, VoiceTaskInput } from "./command";
import type { ParsedTaskSchedule } from "./schedule";

const MAX_ROUTINE_NAME_LENGTH = 60;
const MAX_SLEEP_HOURS = 24;
const MAX_SLEEP_SCORE = 100;

type Workout = NonNullable<Extract<NonNullable<VoiceTaskInput["artifacts"]>[number], { type: "training" }>["data"]>["workouts"][number];

/**
 * Traduz a resposta plana do modelo para a tarefa que o dominio cria. Nunca lanca: uma classificacao errada vira uma
 * tarefa de rotina que o usuario edita depois.
 */
export function toVoiceTaskInput(raw: Partial<RawSpokenCommand>, transcript: string): VoiceTaskInput {
  const fallbackName = transcript.trim().slice(0, MAX_ROUTINE_NAME_LENGTH);

  switch (raw.type) {
    case "food":
      return {
        kind: "meal",
        artifacts: [{ type: "food", data: { inputText: raw.foodInputText?.trim() || transcript.trim() } }],
        tags: [],
      };
    case "sleep": {
      const trackedSleepTime = normalizeSleepMinutes(raw.sleepHours);
      const score = clamp(raw.sleepScore, 0, MAX_SLEEP_SCORE);
      return {
        kind: "sleep",
        artifacts: [
          {
            type: "sleep",
            data: {
              ...(trackedSleepTime === undefined ? {} : { trackedSleepTime }),
              ...(score === undefined ? {} : { score }),
            },
          },
        ],
        tags: [],
      };
    }
    case "training":
      return { kind: "training", artifacts: [{ type: "training", data: { workouts: toWorkouts(raw) } }], tags: [] };
    default:
      return { name: raw.routineName?.trim() || fallbackName, kind: "common", tags: [] };
  }
}

/**
 * Extrai a janela da tarefa. Os limites e a virada de dia ficam com `resolveTaskSchedule`: aqui so passamos adiante o
 * que o modelo disse, sem as chaves que ele deixou vazias.
 */
export function toSpokenWindow(raw: Partial<RawSpokenCommand>): ParsedTaskSchedule {
  const startTimeOfDay = raw.startTimeOfDay?.trim();
  const endTimeOfDay = raw.endTimeOfDay?.trim();
  return {
    ...(startTimeOfDay ? { startTimeOfDay } : {}),
    ...(typeof raw.startOffsetMinutes === "number" ? { startOffsetMinutes: raw.startOffsetMinutes } : {}),
    ...(typeof raw.durationMinutes === "number" ? { durationMinutes: raw.durationMinutes } : {}),
    ...(endTimeOfDay ? { endTimeOfDay } : {}),
  };
}

/**
 * O artefato de sono guarda trackedSleepTime em MINUTOS. Modelos as vezes respondem ja em minutos apesar da instrucao
 * pedir horas decimais, entao qualquer valor acima de 24 e tratado como minutos antes da conversao final.
 */
function normalizeSleepMinutes(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  const hours = value > MAX_SLEEP_HOURS ? value / 60 : value;
  const clampedHours = clamp(hours, 0, MAX_SLEEP_HOURS) ?? 0;
  return Math.round(clampedHours * 60);
}

function clamp(value: number | null | undefined, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(Math.max(value, min), max);
}

function toWorkouts(raw: Partial<RawSpokenCommand>): Workout[] {
  const duration = clamp(raw.workoutDurationMinutes, 0, Number.MAX_SAFE_INTEGER);
  const calories = clamp(raw.workoutCalories, 0, Number.MAX_SAFE_INTEGER);
  const distance = clamp(raw.workoutDistanceKm, 0, Number.MAX_SAFE_INTEGER);

  if (duration === undefined && calories === undefined && distance === undefined) return [];

  const base = { calories: calories ?? 0, duration: duration ?? 0 };
  switch (raw.workoutKind) {
    case "weightlifting":
      return [{ workoutCode: "weightlifting", ...base, sets: [] }];
    case "walking":
    case "running":
    case "treadmill":
      return [{ workoutCode: raw.workoutKind, ...base, distance: distance ?? 0, pace: 0 }];
    default:
      return [{ workoutCode: "free", ...base }];
  }
}
