import type { SleepData } from "@repo/contracts";
import { formatMinutes } from "@/lib/tasks/task-detail-format";

export type SleepStageKey = "deep" | "light" | "rem" | "awake";

export type SleepStageShare = {
  key: SleepStageKey;
  label: string;
  minutes: number;
  /** A parte do estágio na soma dos estágios, em percentual inteiro. */
  share: number;
  duration: string;
};

export type SleepSignal = { name: string; value: string };

export type SleepNight = { stages: SleepStageShare[]; signals: SleepSignal[] };

const STAGES: { key: SleepStageKey; label: string; minutes: (data: SleepData) => number | undefined }[] = [
  { key: "deep", label: "Profundo", minutes: (data) => data.deepMinutes },
  { key: "light", label: "Leve", minutes: (data) => data.lightMinutes },
  { key: "rem", label: "REM", minutes: (data) => data.remMinutes },
  { key: "awake", label: "Acordado", minutes: (data) => data.awakeMinutes },
];

/**
 * As duas seções que o sono enriquecido ganha no detalhe. Estágios: os informados, na ordem fixa da noite, com a parte
 * de cada um no total; se todos os informados somam zero, não há estágios (nada a dividir). Sinais: deitou, acordou,
 * FC de repouso e despertares, só os informados. O registro antigo não tem nenhuma das duas.
 */
export function sleepNightOf(data: SleepData): SleepNight {
  const informed = STAGES.flatMap(({ key, label, minutes }) => {
    const value = minutes(data);
    return value === undefined ? [] : [{ key, label, minutes: value }];
  });
  const total = informed.reduce((sum, stage) => sum + stage.minutes, 0);
  const stages = total > 0
    ? informed.map((stage) => ({ ...stage, share: Math.round((stage.minutes / total) * 100), duration: formatMinutes(stage.minutes) }))
    : [];

  const signals: SleepSignal[] = [];
  if (data.bedtime !== undefined) signals.push({ name: "Deitou", value: data.bedtime });
  if (data.wakeTime !== undefined) signals.push({ name: "Acordou", value: data.wakeTime });
  if (data.restingHeartRateBpm !== undefined) signals.push({ name: "FC de repouso", value: `${data.restingHeartRateBpm} bpm` });
  if (data.awakenings !== undefined) signals.push({ name: "Despertares", value: String(data.awakenings) });
  return { stages, signals };
}
