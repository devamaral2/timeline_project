import { loadFitSdk } from "./fit-sdk";
import type { WorkoutSessionInput } from "@repo/contracts";

/**
 * Le um arquivo `.fit` de atividade (Zepp/Amazfit, Garmin...) e o devolve no formato do `save_workout` (spec #321, ticket
 * #331, ADR 0038). Substitui os scripts Python da skill `wearable-workout-data` (`fit_to_braid.py`, `fit_summary.py`) com as
 * mesmas regras, ja corrigidas:
 *
 * - os numeros do topo saem da MENSAGEM DA SESSAO, nunca da media dos registros (uma sessao que mistura corrida e caminhada
 *   dava 5,00 km/h na sessao contra 5,60 km/h nos registros); os registros so dao a forma (trajeto, passada, janela);
 * - a cadencia e por perna em muitos arquivos do Zepp (`avg_cadence` 60 com 3000 passos em 25 min sao 120 passos/min): o
 *   total e os passos por minuto saem do total de passos, e a cadencia de cada volta e a leitura mais proxima dela;
 * - `time_in_hr_zone` tem seis posicoes: abaixo da zona 1 e as zonas 1 a 5 (nao ha zona 6);
 * - sem distancia (zero ou ausente) nao ha caminhada nem corrida: e treino livre, que nunca afirma uma distancia;
 * - o nome do arquivo do Zepp traz a hora LOCAL e a sessao traz a hora UTC: a diferenca e o fuso.
 */

/** O fuso quando o nome do arquivo nao traz a hora local: America/Sao_Paulo. */
const DEFAULT_OFFSET_MINUTES = -180;
const MAX_ROUTE_POINTS = 120;
/** O limite de voltas do `save_workout`. */
export const MAX_SPLITS = 1000;
const SEMICIRCLES = 180 / 2 ** 31;

type Mesg = Record<string, unknown>;

/** O que o arquivo diz sobre a janela dos registros: so a forma (continuidade, FC do comeco e do fim), nunca os numeros do topo. */
export interface FitRecordWindow {
  count: number;
  firstAt?: string;
  lastAt?: string;
  /** O fim do arquivo costuma seguir gravando depois do treino: a FC final e a da recuperacao, nao a do treino. */
  heartRateFirst?: number;
  heartRateLast?: number;
}

export type FitWorkoutResult =
  | { ok: true; workout: WorkoutSessionInput; recordWindow: FitRecordWindow }
  | { ok: false; reason: string };

const refuse = (reason: string): FitWorkoutResult => ({ ok: false, reason });

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** O primeiro dos campos que e um numero (zero inclusive, como no script antigo). */
function number(mesg: Mesg | undefined, ...fields: string[]): number | undefined {
  for (const field of fields) {
    const value = mesg?.[field];
    if (isNumber(value)) return value;
  }
  return undefined;
}

const round = (value: number, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** `2026-12-01T07:15:00-03:00`: o instante visto no fuso de `offsetMinutes`. */
function withOffset(instant: Date, offsetMinutes: number): string {
  const local = new Date(instant.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, "0");
  return `${local}${sign}${hours}:${minutes}`;
}

/** O fuso em minutos: a diferenca entre a hora local do nome do arquivo (`ZeppAAAAMMDDhhmmss.fit`) e o inicio em UTC. */
function offsetOf(filename: string, startUtc: Date): number {
  const digits = /(\d{14})/.exec(filename)?.[1];
  if (!digits) return DEFAULT_OFFSET_MINUTES;
  const [year, month, day, hour, minute, second] = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8), digits.slice(8, 10), digits.slice(10, 12), digits.slice(12, 14)].map(Number) as [number, number, number, number, number, number];
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // Catorze digitos que nao sao uma data: fica o fuso padrao.
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day || local.getUTCHours() !== hour) return DEFAULT_OFFSET_MINUTES;
  const found = Math.round((local.getTime() - startUtc.getTime()) / 900_000) * 15;
  return Math.abs(found) <= 14 * 60 ? found : DEFAULT_OFFSET_MINUTES;
}

/** Os segundos abaixo da zona 1 seguidos das zonas 1 a 5: da sessao ou, sem ela, da mensagem `time_in_zone` da sessao. */
function zonesOf(session: Mesg, zoneMesgs: Mesg[]): number[] | undefined {
  const own = session.timeInHrZone;
  const zones = Array.isArray(own) && own.length ? own : zoneMesgs.find((mesg) => (mesg.referenceMesg === "session" || mesg.referenceMesg === 18) && Array.isArray(mesg.timeInHrZone) && mesg.timeInHrZone.length)?.timeInHrZone;
  if (!Array.isArray(zones)) return undefined;
  const seconds = zones.map((zone) => (isNumber(zone) ? Math.round(zone) : 0));
  return [...seconds, 0, 0, 0, 0, 0, 0].slice(0, 6);
}

/**
 * O total de PASSOS. O perfil FIT conta passadas (dois passos), mas o Zepp grava passos em `total_cycles`: a cadencia media
 * (passadas por perna por minuto) diz qual dos dois o arquivo usou. Sem cadencia, so o nome do arquivo.
 */
function stepsOf(filename: string, session: Mesg, seconds: number): number | undefined {
  // Um total zerado nao esconde o outro campo.
  const raw = number(session, "totalStrides") || number(session, "totalCycles");
  if (!raw) return undefined;
  const cadence = number(session, "avgRunningCadence", "avgCadence");
  if (cadence && seconds) {
    const perLeg = cadence + (number(session, "avgFractionalCadence") ?? 0);
    return raw / (seconds / 60) / perLeg < 1.5 ? raw * 2 : raw;
  }
  return filename.startsWith("Zepp") ? raw : raw * 2;
}

function kindOf(sport: string, subSport: string, hasDistance: boolean): { type: WorkoutSessionInput["type"]; activity?: "walking" | "running" } {
  if (sport === "running" || sport === "walking" || sport === "hiking") {
    if (subSport === "treadmill") return { type: "treadmill" };
    // Sem distancia nao ha o que andar ou correr: e treino livre.
    if (hasDistance) return { type: "walking_running", activity: sport === "running" ? "running" : "walking" };
  }
  return { type: "free_training" };
}

function spread(records: Mesg[], field: string, scale: number, digits: number): { average: number; min: number; max: number } | undefined {
  const values = records.map((record) => number(record, field)).filter((value): value is number => !!value).map((value) => value * scale);
  if (!values.length) return undefined;
  const shape = (value: number) => round(value, digits);
  return { average: shape(values.reduce((sum, value) => sum + value, 0) / values.length), min: shape(Math.min(...values)), max: shape(Math.max(...values)) };
}

/** `cadencia por perna + fracao`, em passos por minuto (dobrada). */
function doubledCadence(session: Mesg, field: string): number | undefined {
  const value = number(session, field);
  return value ? Math.round((value + (number(session, "maxFractionalCadence") ?? 0)) * 2) : undefined;
}

/** A cadencia de uma volta pode vir em passos por minuto ou por perna: vale a leitura mais proxima da da sessao. */
function lapCadence(lap: Mesg, sessionSpm: number | undefined): number | undefined {
  const raw = number(lap, "avgRunningCadence", "avgCadence");
  if (!raw) return undefined;
  const value = raw + (number(lap, "avgFractionalCadence") ?? 0);
  if (!sessionSpm) return Math.round(value * 2);
  return Math.round([value, value * 2].reduce((best, candidate) => (Math.abs(candidate - sessionSpm) < Math.abs(best - sessionSpm) ? candidate : best)));
}

function routeOf(records: Mesg[]): number[][] | undefined {
  const points: number[][] = [];
  for (const record of records) {
    const lat = number(record, "positionLat");
    const lon = number(record, "positionLong");
    if (lat && lon) points.push([round(lat * SEMICIRCLES, 5), round(lon * SEMICIRCLES, 5)]);
  }
  if (points.length < 2) return undefined;
  if (points.length <= MAX_ROUTE_POINTS) return points;
  const step = (points.length - 1) / (MAX_ROUTE_POINTS - 1);
  return Array.from({ length: MAX_ROUTE_POINTS }, (_, index) => points[Math.round(index * step)] as number[]);
}

function windowOf(records: Mesg[]): FitRecordWindow {
  const stamps = records.map((record) => record.timestamp).filter((stamp): stamp is Date => stamp instanceof Date);
  const hearts = records.map((record) => number(record, "heartRate")).filter((heart): heart is number => heart !== undefined);
  return {
    count: records.length,
    ...(stamps.length ? { firstAt: stamps[0]?.toISOString(), lastAt: stamps.at(-1)?.toISOString() } : {}),
    ...(hearts.length ? { heartRateFirst: hearts[0], heartRateLast: hearts.at(-1) } : {}),
  } as FitRecordWindow;
}

/** Decodifica os bytes e devolve o treino no formato do `save_workout`, ou o motivo de nao ser possivel. */
export async function fitToWorkout(bytes: Uint8Array, filename: string): Promise<FitWorkoutResult> {
  const { Decoder, Stream } = await loadFitSdk();
  let messages: Record<string, Mesg[] | undefined>;
  try {
    const decoder = new Decoder(Stream.fromByteArray(bytes));
    if (!decoder.isFIT()) return refuse(`${filename} não é um arquivo FIT.`);
    if (!decoder.checkIntegrity()) return refuse(`${filename} está corrompido (o CRC do arquivo não confere).`);
    const { messages: read } = decoder.read();
    messages = read as unknown as Record<string, Mesg[] | undefined>;
  } catch (error) {
    return refuse(`Não consegui decodificar ${filename}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const sessions = messages.sessionMesgs ?? [];
  const records = messages.recordMesgs ?? [];
  // Laps e registros de varias sessoes vem misturados: melhor recusar do que gravar um treino somado.
  if (sessions.length > 1) return refuse(`${filename} tem ${sessions.length} sessões: arquivos com mais de uma sessão não são suportados.`);
  const session = sessions[0];
  if (!session) return refuse(`${filename} não tem mensagem de sessão (não é uma atividade).`);

  const seconds = number(session, "totalTimerTime", "totalElapsedTime");
  const elapsed = number(session, "totalElapsedTime");
  const start = session.startTime;
  if (!seconds || seconds <= 0 || !(start instanceof Date)) return refuse(`${filename} não traz a duração nem o início da sessão.`);

  const distance = number(session, "totalDistance") ?? 0;
  const { type, activity } = kindOf(String(session.sport ?? ""), String(session.subSport ?? ""), distance > 0);
  const offset = offsetOf(filename, start);
  const startedAt = withOffset(start, offset);

  const out: Record<string, unknown> = { type, startedAt, durationSeconds: Math.round(seconds) };
  if (activity) out.activity = activity;
  if (elapsed && elapsed - seconds > 5) out.finishedAt = withOffset(new Date(start.getTime() + Math.round(elapsed) * 1000), offset);

  const put = (key: string, value: number | undefined, digits = 0) => {
    if (value !== undefined) out[key] = round(value, digits);
  };
  put("calories", number(session, "totalCalories"));
  put("avgHeartRateBpm", number(session, "avgHeartRate") || undefined);
  put("maxHeartRateBpm", number(session, "maxHeartRate") || undefined);
  put("minHeartRateBpm", number(session, "minHeartRate") || undefined);
  const zones = zonesOf(session, messages.timeInZoneMesgs ?? []);
  if (zones) out.hrZoneSeconds = zones;
  put("aerobicTrainingEffect", number(session, "totalTrainingEffect"), 1);
  put("anaerobicTrainingEffect", number(session, "totalAnaerobicTrainingEffect"), 1);
  put("trainingLoad", number(session, "trainingLoadPeak"));
  out.sourceFile = filename;
  const recordWindow = windowOf(records);
  if (type === "free_training") return { ok: true, workout: out as unknown as WorkoutSessionInput, recordWindow };

  if (distance) {
    put("distanceMeters", distance);
    put("avgSpeedKmh", (distance / seconds) * 3.6, 2);
  }
  const top = number(session, "enhancedMaxSpeed", "maxSpeed");
  put("maxSpeedKmh", top ? top * 3.6 : undefined, 2);
  const steps = stepsOf(filename, session, seconds);
  if (steps) {
    put("steps", steps);
    put("cadenceSpm", (steps / seconds) * 60);
  }
  put("maxCadenceSpm", doubledCadence(session, "maxRunningCadence") ?? doubledCadence(session, "maxCadence"));
  const length = number(session, "avgStepLength");
  put("strideLengthMeters", length ? length / 1000 : undefined, 2);
  for (const [key, field, scale, digits] of [
    ["groundContactMs", "stanceTime", 1, 0], ["verticalOscillationCm", "verticalOscillation", 0.1, 1], ["verticalRatioPercent", "verticalRatio", 1, 1],
  ] as const) {
    const measured = spread(records, field, scale, digits);
    if (measured) out[key] = measured;
  }

  const sessionSpm = out.cadenceSpm as number | undefined;
  const splits = (messages.lapMesgs ?? []).flatMap((lap) => {
    const meters = number(lap, "totalDistance");
    const duration = number(lap, "totalTimerTime", "totalElapsedTime");
    if (!meters || !duration) return [];
    const heart = number(lap, "avgHeartRate");
    const calories = number(lap, "totalCalories");
    const cadence = lapCadence(lap, sessionSpm);
    return [{
      distanceMeters: Math.round(meters), durationSeconds: Math.round(duration),
      ...(heart ? { heartRateBpm: Math.round(heart) } : {}), ...(calories ? { calories: Math.round(calories) } : {}), ...(cadence ? { cadenceSpm: cadence } : {}),
    }];
  });
  // O `save_workout` recusaria a saida, e cortar voltas gravaria um treino incompleto sem avisar.
  if (splits.length > MAX_SPLITS) return refuse(`${filename} tem ${splits.length} voltas: o limite é ${MAX_SPLITS} e nenhuma foi descartada.`);
  if (splits.length) out.splits = splits;

  if (type === "walking_running") {
    const route = routeOf(records);
    if (route) out.route = route;
  }
  return { ok: true, workout: out as unknown as WorkoutSessionInput, recordWindow };
}
