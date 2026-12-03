import type { SleepData, SleepPreviousNight } from "@repo/contracts";
import { shiftDayKey, weekday } from "@repo/timeline";
import { formatDecimal, formatMinutes, MONTHS } from "@/lib/tasks/task-detail-format";

export type SleepStageKey = "deep" | "light" | "rem" | "awake";

export type SleepStageShare = {
  key: SleepStageKey;
  label: string;
  minutes: number;
  /** A parte do estágio na soma dos estágios, em percentual inteiro. */
  share: number;
  duration: string;
};

/** A chave estável do sinal: quem decide o que mostrar junto dele usa a chave, nunca o rótulo. */
export type SleepSignalKey = "bedtime" | "wakeTime" | "restingHeartRate" | "awakenings";

export type SleepSignal = { key: SleepSignalKey; name: string; value: string };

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
  if (data.bedtime !== undefined) signals.push({ key: "bedtime", name: "Deitou", value: data.bedtime });
  if (data.wakeTime !== undefined) signals.push({ key: "wakeTime", name: "Acordou", value: data.wakeTime });
  if (data.restingHeartRateBpm !== undefined) signals.push({ key: "restingHeartRate", name: "FC de repouso", value: `${data.restingHeartRateBpm} bpm` });
  if (data.awakenings !== undefined) signals.push({ key: "awakenings", name: "Despertares", value: String(data.awakenings) });
  return { stages, signals };
}

/** O estágio que mudou: a direção e os dois valores da pílula (`↑ 29 → 48 min`). */
export type SleepStageDelta = { key: SleepStageKey; text: string };

export type SleepComparison = {
  /** "Quarta, 2 de dezembro · 01:44 → 05:01", só com as partes informadas; `null` na noite sem data nem horários. */
  title: string | null;
  /** Os estágios informados nas duas noites que mudaram 5 min ou mais, na ordem da noite. */
  stageDeltas: SleepStageDelta[];
  /** "ontem" ou "em DD/MM"; `null` sem noite anterior. */
  previousLabel: string | null;
  /** "ontem: 72 bpm" ou "em 28/11: 72 bpm"; `null` quando a anterior não informa a FC de repouso. */
  previousHeartRate: string | null;
  /** "ontem: 7"; `null` quando a anterior não informa os despertares. */
  previousAwakenings: string | null;
  /** "Comparando com 01/12 (3h 19min, nota 40)."; `null` sem noite anterior. */
  sentence: string | null;
};

/** A menor mudança, em minutos, que um estágio precisa ter entre as duas noites para ganhar a pílula. */
const STAGE_DELTA_MIN_MINUTES = 5;

/** "Quarta, 2 de dezembro" a partir de `AAAA-MM-DD`, sem fuso: a data é o dia civil em que a pessoa acordou. */
function longDateOf(date: string): string {
  const [, month, day] = date.split("-").map(Number) as [number, number, number];
  return `${weekday(date).replace("-feira", "")}, ${day} de ${MONTHS[month - 1]}`;
}

/** "28/11" a partir de `AAAA-MM-DD`. */
function shortDateOf(date: string): string {
  const [, month, day] = date.split("-");
  return `${day}/${month}`;
}

/** A janela de sono: "01:44 → 05:01" com os dois horários; com um só, diz qual deles. */
function windowOf(data: SleepData): string | null {
  if (data.bedtime !== undefined && data.wakeTime !== undefined) return `${data.bedtime} → ${data.wakeTime}`;
  if (data.bedtime !== undefined) return `deitou ${data.bedtime}`;
  if (data.wakeTime !== undefined) return `acordou ${data.wakeTime}`;
  return null;
}

/** "3h 19min", "45min", "7h": a duração da frase de comparação. */
function compactDuration(total: number): string {
  const minutes = Math.max(0, Math.round(total));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}min`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}min`;
}

/** "29 → 48 min" quando os dois lados cabem na hora; senão cada lado com a unidade ("1 h 39 → 1 h 44"). */
function stageValuesText(previous: number, current: number): string {
  if (Math.round(previous) < 60 && Math.round(current) < 60) return `${Math.round(previous)} → ${Math.round(current)} min`;
  return `${formatMinutes(previous)} → ${formatMinutes(current)}`;
}

/**
 * O que o detalhe do Sono mostra além da noite: o título e, havendo noite anterior, o comparativo. Funções puras, sem
 * rede: a anterior vem da leitura do artefato (`previousNight`). Sem `date` em uma das noites, não há comparativo
 * (o rótulo "ontem" e a frase dependem dela); o título sai com o que a noite tiver. As pílulas e os valores anteriores
 * são neutros: não dizem se subir é bom ou ruim.
 */
export function sleepComparisonOf(data: SleepData, previous: SleepPreviousNight | null | undefined): SleepComparison {
  const title = [data.date !== undefined ? longDateOf(data.date) : null, windowOf(data)].filter((part) => part !== null).join(" · ") || null;
  if (!previous || data.date === undefined) {
    return { title, stageDeltas: [], previousLabel: null, previousHeartRate: null, previousAwakenings: null, sentence: null };
  }

  const stageDeltas = STAGES.flatMap(({ key, minutes }): SleepStageDelta[] => {
    const now = minutes(data);
    const before = minutes(previous.data);
    if (now === undefined || before === undefined || Math.abs(now - before) < STAGE_DELTA_MIN_MINUTES) return [];
    return [{ key, text: `${now > before ? "↑" : "↓"} ${stageValuesText(before, now)}` }];
  });

  const previousLabel = previous.date === shiftDayKey(data.date, -1) ? "ontem" : `em ${shortDateOf(previous.date)}`;
  const { restingHeartRateBpm, awakenings, trackedSleepTime, score } = previous.data;
  return {
    title,
    stageDeltas,
    previousLabel,
    previousHeartRate: restingHeartRateBpm !== undefined ? `${previousLabel}: ${restingHeartRateBpm} bpm` : null,
    previousAwakenings: awakenings !== undefined ? `${previousLabel}: ${awakenings}` : null,
    sentence: `Comparando com ${shortDateOf(previous.date)} (${compactDuration(trackedSleepTime)}, nota ${formatDecimal(score)}).`,
  };
}
