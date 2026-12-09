import { loadFitSdk, type FitSdk } from "../fit-sdk";

/**
 * Os arquivos `.fit` dos testes sao SINTETICOS: nao ha um `.fit` real do relogio no repositorio (nem de onde baixar um sem
 * confiar numa fonte desconhecida). Eles sao escritos com o codificador do proprio SDK da Garmin, com o formato que o Zepp
 * usa: `total_cycles` com os PASSOS (nao as passadas), `avg_cadence` por perna, `time_in_hr_zone` com seis posicoes
 * (abaixo da zona 1 e as zonas 1 a 5) e o nome do arquivo com a hora LOCAL. Um arquivo de verdade deve substituir estes
 * quando houver um.
 */

export interface FitLapSpec {
  seconds: number;
  meters: number;
  heartRate?: number;
  calories?: number;
  /** `avg_cadence` da volta: por perna (o Zepp) ou ja em passos por minuto. */
  cadence?: number;
}

export interface FitRecordSpec {
  secondsIn: number;
  heartRate?: number;
  speed?: number;
  /** Em graus. */
  latitude?: number;
  longitude?: number;
  stanceTime?: number;
  /** Em mm. */
  verticalOscillation?: number;
  verticalRatio?: number;
}

export interface FitSessionSpec {
  start: Date;
  sport?: string;
  subSport?: string;
  timerSeconds: number;
  elapsedSeconds?: number;
  meters?: number;
  /** `total_cycles`: o numero de passos no Zepp. */
  cycles?: number;
  /** `avg_cadence`: por perna, como o Zepp grava. */
  cadence?: number;
  fractionalCadence?: number;
  maxCadence?: number;
  calories?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  minHeartRate?: number;
  /** As seis posicoes de `time_in_hr_zone`: abaixo da zona 1 e as zonas 1 a 5. */
  zones?: number[];
  /** As zonas vem numa mensagem `time_in_zone` da sessao, e nao na propria sessao. */
  zonesInOwnMessage?: boolean;
  aerobicTrainingEffect?: number;
  anaerobicTrainingEffect?: number;
  trainingLoadPeak?: number;
  avgSpeed?: number;
  maxSpeed?: number;
  /** `avg_step_length`, em mm. */
  stepLength?: number;
  laps?: FitLapSpec[];
  records?: FitRecordSpec[];
}

const SEMICIRCLES = 2 ** 31 / 180;
const at = (start: Date, seconds: number) => new Date(start.getTime() + seconds * 1000);

type Writer = (mesgNum: number, mesg: Record<string, unknown>) => void;

function writeSession(write: Writer, sdk: FitSdk, spec: FitSessionSpec): void {
  const { Profile } = sdk;
  const { start } = spec;
  for (const record of spec.records ?? []) {
    write(Profile.MesgNum.RECORD, {
      timestamp: at(start, record.secondsIn),
      ...(record.heartRate === undefined ? {} : { heartRate: record.heartRate }),
      ...(record.speed === undefined ? {} : { speed: record.speed }),
      ...(record.latitude === undefined ? {} : { positionLat: Math.round(record.latitude * SEMICIRCLES) }),
      ...(record.longitude === undefined ? {} : { positionLong: Math.round(record.longitude * SEMICIRCLES) }),
      ...(record.stanceTime === undefined ? {} : { stanceTime: record.stanceTime }),
      ...(record.verticalOscillation === undefined ? {} : { verticalOscillation: record.verticalOscillation }),
      ...(record.verticalRatio === undefined ? {} : { verticalRatio: record.verticalRatio }),
    });
  }
  let offset = 0;
  for (const lap of spec.laps ?? []) {
    write(Profile.MesgNum.LAP, {
      timestamp: at(start, offset + lap.seconds), startTime: at(start, offset),
      totalTimerTime: lap.seconds, totalElapsedTime: lap.seconds, totalDistance: lap.meters,
      ...(lap.heartRate === undefined ? {} : { avgHeartRate: lap.heartRate }),
      ...(lap.calories === undefined ? {} : { totalCalories: lap.calories }),
      ...(lap.cadence === undefined ? {} : { avgCadence: lap.cadence }),
    });
    offset += lap.seconds;
  }
  const elapsed = spec.elapsedSeconds ?? spec.timerSeconds;
  if (spec.zones && spec.zonesInOwnMessage) {
    write(Profile.MesgNum.TIME_IN_ZONE, { timestamp: at(start, elapsed), referenceMesg: "session", timeInHrZone: spec.zones });
  }
  write(Profile.MesgNum.SESSION, {
    timestamp: at(start, elapsed), startTime: start,
    sport: spec.sport ?? "walking", subSport: spec.subSport ?? "generic",
    totalTimerTime: spec.timerSeconds, totalElapsedTime: elapsed,
    ...(spec.meters === undefined ? {} : { totalDistance: spec.meters }),
    ...(spec.cycles === undefined ? {} : { totalCycles: spec.cycles }),
    ...(spec.cadence === undefined ? {} : { avgCadence: spec.cadence }),
    ...(spec.fractionalCadence === undefined ? {} : { avgFractionalCadence: spec.fractionalCadence }),
    ...(spec.maxCadence === undefined ? {} : { maxCadence: spec.maxCadence }),
    ...(spec.calories === undefined ? {} : { totalCalories: spec.calories }),
    ...(spec.avgHeartRate === undefined ? {} : { avgHeartRate: spec.avgHeartRate }),
    ...(spec.maxHeartRate === undefined ? {} : { maxHeartRate: spec.maxHeartRate }),
    ...(spec.minHeartRate === undefined ? {} : { minHeartRate: spec.minHeartRate }),
    ...(spec.zones && !spec.zonesInOwnMessage ? { timeInHrZone: spec.zones } : {}),
    ...(spec.aerobicTrainingEffect === undefined ? {} : { totalTrainingEffect: spec.aerobicTrainingEffect }),
    ...(spec.anaerobicTrainingEffect === undefined ? {} : { totalAnaerobicTrainingEffect: spec.anaerobicTrainingEffect }),
    ...(spec.trainingLoadPeak === undefined ? {} : { trainingLoadPeak: spec.trainingLoadPeak }),
    ...(spec.avgSpeed === undefined ? {} : { avgSpeed: spec.avgSpeed }),
    ...(spec.maxSpeed === undefined ? {} : { enhancedMaxSpeed: spec.maxSpeed }),
    ...(spec.stepLength === undefined ? {} : { avgStepLength: spec.stepLength }),
  });
}

/** Um arquivo de atividade com uma ou mais sessoes. */
export async function buildFit(...sessions: FitSessionSpec[]): Promise<Uint8Array> {
  const sdk = await loadFitSdk();
  const encoder = new sdk.Encoder();
  const write: Writer = (mesgNum, mesg) => encoder.onMesg(mesgNum, mesg as never);
  write(sdk.Profile.MesgNum.FILE_ID, { type: "activity", manufacturer: "development", timeCreated: sessions[0]?.start ?? new Date() });
  for (const session of sessions) writeSession(write, sdk, session);
  return encoder.close();
}

/** O nome que o Zepp da ao arquivo: a hora LOCAL do inicio (UTC-3 aqui), sem separadores. */
export function zeppFileName(start: Date, offsetMinutes = -180): string {
  const local = new Date(start.getTime() + offsetMinutes * 60_000).toISOString().replace(/\D/g, "").slice(0, 14);
  return `Zepp${local}.fit`;
}

/**
 * A caminhada do exemplo da skill do relogio: 25 min, `total_cycles` de 3000 PASSOS e `avg_cadence` 60 por perna (120
 * passos por minuto), tres voltas, as seis posicoes das zonas e uma janela de registros com a FC e o trajeto. O inicio
 * e 2026-12-01 07:15 no horario local (UTC-3).
 */
export const WALK_START = new Date("2026-12-01T10:15:00Z");

export async function zeppWalk(overrides: Partial<FitSessionSpec> = {}): Promise<{ filename: string; bytes: Uint8Array }> {
  const spec: FitSessionSpec = {
    start: WALK_START, sport: "walking", subSport: "generic",
    timerSeconds: 1500, elapsedSeconds: 1620, meters: 2400, cycles: 3000, cadence: 60, calories: 150,
    avgHeartRate: 124, maxHeartRate: 151, minHeartRate: 82,
    zones: [30, 120, 600, 500, 200, 50],
    aerobicTrainingEffect: 3.04, anaerobicTrainingEffect: 1.46, trainingLoadPeak: 41.4,
    maxSpeed: 2.5, stepLength: 800,
    laps: [
      { seconds: 500, meters: 800, heartRate: 118, calories: 48, cadence: 58 },
      { seconds: 500, meters: 800, heartRate: 126, calories: 50, cadence: 60 },
      { seconds: 500, meters: 800, heartRate: 128, calories: 52, cadence: 61 },
    ],
    records: [
      { secondsIn: 0, heartRate: 90, speed: 0.5, latitude: -23.5, longitude: -46.6, stanceTime: 250, verticalOscillation: 80, verticalRatio: 8 },
      { secondsIn: 700, heartRate: 130, speed: 1.9, latitude: -23.501, longitude: -46.601, stanceTime: 270, verticalOscillation: 90, verticalRatio: 9 },
      { secondsIn: 1620, heartRate: 80, speed: 0, latitude: -23.502, longitude: -46.602, stanceTime: 260, verticalOscillation: 85, verticalRatio: 10 },
    ],
    ...overrides,
  };
  return { filename: zeppFileName(spec.start), bytes: await buildFit(spec) };
}
