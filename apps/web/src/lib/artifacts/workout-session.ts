import type { FreeTrainingData, TreadmillData, WalkingRunningData, WorkoutRange, WorkoutSplit } from "@repo/contracts";
import type { WorkoutSessionArtifactType } from "@repo/contracts/artifact-types";
import { dayKeyOf, TIMELINE_TIME_ZONE, weekday } from "@repo/timeline";
import { formatDecimal, MONTHS } from "@/lib/tasks/task-detail-format";

/**
 * O que a tela de um treino do relógio mostra (ADR 0035): funções puras, para o Android copiar a regra linha a linha.
 * Só entra o que o relógio informou; seção sem dado não existe.
 */

export type WorkoutFigure = { label: string; value: string; unit?: string };
export type WorkoutStat = { value: string; label: string };
export type WorkoutSignal = { name: string; value: string; aside?: string };
export type WorkoutZone = {
  /** A posição da faixa, de 1 a 6, que escolhe a cor. */
  zone: number;
  /** "< Z1" (abaixo da zona 1) ou de "Z1" a "Z5", como o relógio conta. */
  label: string;
  time: string | null;
  percent: string | null;
  seconds: number;
};
export type WorkoutSplitRow = {
  /** A posição do trecho na sessão, a partir de 1. */
  order: number;
  label: string;
  pace: string;
  /** A barra do trecho, de 0 a 100: o mais rápido enche. */
  speed: number;
  /** O trecho que não fecha 1 km. */
  partial: boolean;
  heartRate: string | null;
  calories: string | null;
  cadence: string | null;
};
export type WorkoutFormRow = {
  name: string;
  value: string;
  min: string;
  max: string;
  /** Onde a média cai entre o mínimo e o máximo, de 0 a 100. */
  position: number;
};
export type WorkoutRoute = { path: string; start: [number, number]; end: [number, number] };
export type WorkoutEffect = { rows: { name: string; value: string; amount: number }[]; load: string | null };

export type WorkoutView = {
  title: string;
  headline: WorkoutFigure;
  side: WorkoutFigure | null;
  stats: WorkoutStat[];
  route: WorkoutRoute | null;
  splits: WorkoutSplitRow[];
  form: WorkoutFormRow[];
  zones: WorkoutZone[];
  signals: WorkoutSignal[];
  effect: WorkoutEffect | null;
};

export const WORKOUT_ROUTE_BOX = { width: 356, height: 170, padding: 18 } as const;

const twoDecimals = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hourMinute = new Intl.DateTimeFormat("pt-BR", { timeZone: TIMELINE_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

/** "1:13:17" ou "26:55". */
export function workoutClock(totalSeconds: number): string {
  const total = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export function workoutKilometres(meters: number): string {
  return twoDecimals.format(meters / 1000);
}

/** O ritmo em segundos por km; `null` sem distância. */
export function workoutPaceSeconds(meters: number | undefined, seconds: number): number | null {
  return meters && meters > 0 ? Math.round(seconds / (meters / 1000)) : null;
}

function titleOf(data: FreeTrainingData): string {
  const start = new Date(data.startedAt);
  const finish = data.finishedAt ? new Date(data.finishedAt) : new Date(start.getTime() + data.durationSeconds * 1000);
  const key = dayKeyOf(start);
  const [, month, day] = key.split("-").map(Number) as [number, number, number];
  return `${weekday(key).replace("-feira", "")}, ${day} de ${MONTHS[month - 1]} · ${hourMinute.format(start)} → ${hourMinute.format(finish)}`;
}

function splitRows(splits: WorkoutSplit[]): WorkoutSplitRow[] {
  const paces = splits.map((split) => split.durationSeconds / (split.distanceMeters / 1000));
  const fastest = Math.min(...paces);
  let kilometre = 0;
  return splits.map((split, index) => {
    const full = split.distanceMeters >= 995 && split.distanceMeters <= 1005;
    if (full) kilometre += 1;
    return {
      order: index + 1,
      label: full ? `km ${kilometre}` : `${workoutKilometres(split.distanceMeters)} km`,
      pace: workoutClock(paces[index]!),
      speed: Math.round((100 * fastest) / paces[index]!),
      partial: !full,
      heartRate: split.heartRateBpm === undefined ? null : formatDecimal(Math.round(split.heartRateBpm)),
      calories: split.calories === undefined ? null : formatDecimal(Math.round(split.calories)),
      cadence: split.cadenceSpm === undefined ? null : formatDecimal(Math.round(split.cadenceSpm)),
    };
  });
}

function formRow(name: string, range: WorkoutRange | undefined, unit: string, format: (value: number) => string): WorkoutFormRow[] {
  if (!range) return [];
  const span = range.max - range.min;
  const position = span > 0 ? Math.round((100 * (range.average - range.min)) / span) : 50;
  return [{ name, value: `${format(range.average)} ${unit}`, min: format(range.min), max: format(range.max), position: Math.min(100, Math.max(0, position)) }];
}

/** O trajeto do GPS desenhado na caixa, sem mapa: leste para a direita, norte para cima, sem esticar. */
export function workoutRouteOf(points: [number, number][] | undefined): WorkoutRoute | null {
  if (!points || points.length < 2) return null;
  const latitudes = points.map(([latitude]) => latitude);
  const meanLatitude = latitudes.reduce((sum, value) => sum + value, 0) / latitudes.length;
  const shrink = Math.cos((meanLatitude * Math.PI) / 180);
  const flat = points.map(([latitude, longitude]) => [longitude * shrink, -latitude] as const);
  const xs = flat.map(([x]) => x);
  const ys = flat.map(([, y]) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  if (spanX === 0 && spanY === 0) return null;
  const { width, height, padding } = WORKOUT_ROUTE_BOX;
  const scale = Math.min((width - 2 * padding) / (spanX || Number.MIN_VALUE), (height - 2 * padding) / (spanY || Number.MIN_VALUE));
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const round = (value: number) => Math.round(value * 10) / 10;
  const drawn = flat.map(([x, y]) => [round(offsetX + (x - minX) * scale), round(offsetY + (y - minY) * scale)] as [number, number]);
  return { path: `M${drawn.map(([x, y]) => `${x} ${y}`).join("L")}`, start: drawn[0]!, end: drawn[drawn.length - 1]! };
}

function zonesOf(seconds: number[] | undefined): WorkoutZone[] {
  if (!seconds) return [];
  const total = seconds.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return [];
  return seconds.map((value, index) => ({
    zone: index + 1,
    label: index === 0 ? "< Z1" : `Z${index}`,
    seconds: value,
    time: value > 0 ? workoutClock(value) : null,
    percent: value > 0 ? `${oneDecimal.format((100 * value) / total)}%` : null,
  }));
}

function effectOf(data: FreeTrainingData): WorkoutEffect | null {
  const rows = [
    { name: "Aeróbico", amount: data.aerobicTrainingEffect },
    { name: "Anaeróbico", amount: data.anaerobicTrainingEffect },
  ].flatMap(({ name, amount }) => (amount === undefined ? [] : [{ name, amount, value: oneDecimal.format(amount) }]));
  const load = data.trainingLoad === undefined ? null : formatDecimal(Math.round(data.trainingLoad));
  return rows.length === 0 && load === null ? null : { rows, load };
}

const whole = (value: number) => formatDecimal(Math.round(value));

export function workoutViewOf(type: WorkoutSessionArtifactType, data: WalkingRunningData | TreadmillData | FreeTrainingData): WorkoutView {
  const moving: Partial<WalkingRunningData> = type === "free_training" ? {} : (data as WalkingRunningData);
  const distance = moving.distanceMeters && moving.distanceMeters > 0 ? moving.distanceMeters : undefined;
  const pace = workoutPaceSeconds(distance, data.durationSeconds);
  const clock = workoutClock(data.durationSeconds);
  const calories = data.calories === undefined ? null : whole(data.calories);

  const headline: WorkoutFigure = distance
    ? { label: "Distância", value: workoutKilometres(distance), unit: "km" }
    : { label: "Duração", value: clock };
  const side: WorkoutFigure | null = distance ? { label: "Duração", value: clock } : calories ? { label: "Calorias", value: `${calories} kcal` } : null;

  const heart = (value: number | undefined, label: string): WorkoutStat[] => (value === undefined ? [] : [{ value: whole(value), label }]);
  const stats: WorkoutStat[] = distance
    ? [
        ...(pace === null ? [] : [{ value: workoutClock(pace), label: "ritmo médio /km" }]),
        ...heart(data.avgHeartRateBpm, "FC média, bpm"),
        ...(calories ? [{ value: calories, label: "kcal" }] : []),
      ]
    : [...heart(data.avgHeartRateBpm, "FC média, bpm"), ...heart(data.maxHeartRateBpm, "FC máxima"), ...heart(data.minHeartRateBpm, "FC mínima")];

  // Sem distância, a FC máxima já está nos três números do topo e não se repete aqui.
  const signals: WorkoutSignal[] = [];
  // Com a medida principal, o extremo vai ao lado dela; sem ela, o extremo aparece sozinho.
  const signal = (name: string, main: number | undefined, aloneName: string, prefix: string, extreme: number | undefined, format: (value: number) => string, unit: string) => {
    if (main !== undefined) signals.push({ name, value: `${format(main)} ${unit}`, aside: extreme === undefined ? undefined : `${prefix} ${format(extreme)}` });
    else if (extreme !== undefined) signals.push({ name: aloneName, value: `${format(extreme)} ${unit}` });
  };
  if (distance) signal("FC máxima", data.maxHeartRateBpm, "FC mínima", "mín", data.minHeartRateBpm, whole, "bpm");
  const decimals = (value: number) => twoDecimals.format(value);
  signal("Velocidade média", moving.avgSpeedKmh, "Velocidade máxima", "máx", moving.maxSpeedKmh, decimals, "km/h");
  signal("Cadência", moving.cadenceSpm, "Cadência máxima", "máx", moving.maxCadenceSpm, whole, "passos/min");
  if (moving.steps !== undefined) signals.push({ name: "Passos", value: whole(moving.steps) });
  if (moving.strideLengthMeters !== undefined) signals.push({ name: "Passada média", value: `${twoDecimals.format(moving.strideLengthMeters)} m` });

  return {
    title: titleOf(data),
    headline,
    side,
    stats,
    route: type === "walking_running" ? workoutRouteOf(moving.route) : null,
    splits: moving.splits && moving.splits.length > 0 ? splitRows(moving.splits) : [],
    form: [
      ...formRow("Contato com o solo", moving.groundContactMs, "ms", whole),
      ...formRow("Oscilação vertical", moving.verticalOscillationCm, "cm", (value) => oneDecimal.format(value)),
      ...formRow("Razão vertical", moving.verticalRatioPercent, "%", (value) => oneDecimal.format(value)),
    ],
    zones: zonesOf(data.hrZoneSeconds),
    signals,
    effect: effectOf(data),
  };
}
