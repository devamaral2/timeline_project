/**
 * Fixtures do treino do relógio (ADR 0035): as saídas de `workoutViewOf`, `workoutRouteOf`, `workoutClock`,
 * `workoutKilometres` e `workoutPaceSeconds` do web, e as linhas de lista dos três tipos. A porta Kotlin
 * (`domain/artifact/WorkoutSession.kt`) é conferida contra elas, campo a campo.
 *
 * Todos os valores são inventados (as coordenadas ficam junto de 0,0): o repositório é público.
 */
import { artifactSchema } from "../../../packages/contracts/src/schemas";
import { artifactRowFacts, artifactRowLayout } from "../../../apps/web/src/lib/artifacts/artifact-row";
import { workoutClock, workoutKilometres, workoutPaceSeconds, workoutRouteOf, workoutViewOf } from "../../../apps/web/src/lib/artifacts/workout-session";

function session(id: string, name: string, type: string, data: Record<string, unknown>) {
  return artifactSchema.parse({
    schemaVersion: 1,
    id,
    name,
    type,
    data,
    global: false,
    derived: false,
    tags: ["treino"],
    revision: 1,
    createdAt: "2027-03-02T12:00:00.000Z",
    updatedAt: "2027-03-02T12:00:00.000Z",
  });
}

const START = "2027-03-02T07:00:00-03:00";

const ROUTE: [number, number][] = [
  [0, 0], [0.0021, 0.0004], [0.0043, 0.0019], [0.0051, 0.0047], [0.0032, 0.0068], [0.0008, 0.0055], [-0.0006, 0.0023], [0.0001, 0.0002],
];

const WALK = {
  activity: "walking",
  startedAt: START,
  finishedAt: "2027-03-02T07:40:00-03:00",
  durationSeconds: 2400,
  calories: 200,
  avgHeartRateBpm: 120,
  maxHeartRateBpm: 150,
  minHeartRateBpm: 90,
  hrZoneSeconds: [600, 1200, 600, 0, 0, 0],
  aerobicTrainingEffect: 2.4,
  anaerobicTrainingEffect: 0.3,
  trainingLoad: 41.5,
  sourceFile: "exemplo.fit",
  distanceMeters: 2500,
  avgSpeedKmh: 3.75,
  maxSpeedKmh: 5.125,
  cadenceSpm: 104.5,
  maxCadenceSpm: 121,
  steps: 4120,
  strideLengthMeters: 0.605,
  groundContactMs: { average: 300, min: 200, max: 600 },
  verticalOscillationCm: { average: 6.25, min: 4.05, max: 9.15 },
  verticalRatioPercent: { average: 8.5, min: 8.5, max: 8.5 },
  splits: [
    { distanceMeters: 1000, durationSeconds: 1000, heartRateBpm: 110.5, calories: 80.4, cadenceSpm: 103 },
    { distanceMeters: 995, durationSeconds: 900 },
    { distanceMeters: 505, durationSeconds: 500, heartRateBpm: 128 },
  ],
  route: ROUTE,
};

const { activity: _activity, route: _route, ...TREADMILL } = WALK;

/** Uma sessão de cada forma: completa, mínima, sem distância, com zeros, longa e na virada do dia. */
const SESSIONS = [
  session("doc-walk", "Caminhada", "walking_running", WALK),
  session("doc-run-long", "Corrida longa", "walking_running", {
    activity: "running",
    // 02:30 em UTC ainda é a noite anterior em São Paulo; sem fim, com a duração quebrada.
    startedAt: "2027-03-07T02:30:00Z",
    durationSeconds: 4396.6,
    calories: 1234.5,
    avgHeartRateBpm: 151.5,
    distanceMeters: 12345.6,
    avgSpeedKmh: 10,
    splits: [
      { distanceMeters: 1005, durationSeconds: 300 },
      { distanceMeters: 1006, durationSeconds: 3600 },
      { distanceMeters: 994, durationSeconds: 330 },
    ],
    route: [[0, 0], [0, 0.01]],
  }),
  // Sem distância (zero é como não informada), com os campos de deslocamento que ainda aparecem.
  session("doc-walk-still", "Caminhada parada", "walking_running", {
    activity: "walking",
    startedAt: START,
    durationSeconds: 59,
    calories: 0,
    maxHeartRateBpm: 99,
    minHeartRateBpm: 61,
    distanceMeters: 0,
    steps: 0,
    hrZoneSeconds: [0, 0, 0, 0, 0, 0],
    trainingLoad: 0,
    splits: [],
    route: [[0.001, 0.001], [0.001, 0.001]],
  }),
  // Só os extremos, sem as médias, e um início com mais casas de segundo do que o `OffsetDateTime` aceita.
  session("doc-walk-extremes", "Só os extremos", "walking_running", {
    activity: "walking",
    startedAt: "2027-03-02T07:00:00.1234567891-03:00",
    durationSeconds: 600,
    distanceMeters: 1000,
    minHeartRateBpm: 90,
    maxSpeedKmh: 7,
    maxCadenceSpm: 150,
  }),
  session("doc-treadmill", "Esteira", "treadmill", TREADMILL),
  session("doc-treadmill-bare", "Esteira sem medidas", "treadmill", { startedAt: START, durationSeconds: 1800 }),
  session("doc-free", "Treino livre", "free_training", {
    startedAt: "2027-03-02T18:00:00-03:00",
    durationSeconds: 3725,
    calories: 300,
    avgHeartRateBpm: 130,
    maxHeartRateBpm: 170,
    minHeartRateBpm: 80,
    hrZoneSeconds: [1, 725, 1500, 1000, 450, 49],
    aerobicTrainingEffect: 2.5,
  }),
  session("doc-free-load", "Treino só com carga", "free_training", {
    startedAt: "2027-12-31T23:50:00-03:00",
    durationSeconds: 1200,
    trainingLoad: 1500,
  }),
  session("doc-free-brief", "Treino curtíssimo", "free_training", { startedAt: START, durationSeconds: 29, avgHeartRateBpm: 88.5 }),
];

const ROUTES: ([number, number][] | undefined)[] = [
  undefined,
  [],
  [[0.001, 0.001]],
  [[0.001, 0.001], [0.001, 0.001]],
  [[0, 0], [0.01, 0]],
  [[0, 0], [0, 0.01]],
  [[0, 0], [0.01, 0], [0.01, 0.01]],
  [[-0.002, -0.009], [0.004, -0.001], [0.0007, 0.0093], [-0.0031, 0.0012]],
  ROUTE,
];

const CLOCKS = [0, 0.4, 0.5, 59, 59.5, 60, 61, 600, 3599.5, 3600, 3725, 4000, 36000, -3];
const DISTANCES = [0, 4, 5, 995, 1000, 1005, 2500, 12345.6, 1234567];
const PACES: [number | undefined, number][] = [[undefined, 600], [0, 600], [1000, 300.5], [2500, 2400], [12345.6, 4396.6]];

export function workoutSessionFixtures() {
  const now = new Date("2027-03-02T15:00:00.000Z");
  return {
    "workout-session": {
      sessions: SESSIONS.map((artifact) => {
        const facts = artifactRowFacts(artifact as never, now);
        return {
          artifact,
          view: workoutViewOf(artifact.type as never, artifact.data as never),
          facts,
          layout: artifactRowLayout(facts),
        };
      }),
      now: now.toISOString(),
      workoutRouteOf: ROUTES.map((points) => ({ args: [points ?? null], result: workoutRouteOf(points) })),
      workoutClock: CLOCKS.map((seconds) => ({ args: [seconds], result: workoutClock(seconds) })),
      workoutKilometres: DISTANCES.map((meters) => ({ args: [meters], result: workoutKilometres(meters) })),
      workoutPaceSeconds: PACES.map(([meters, seconds]) => ({ args: [meters ?? null, seconds], result: workoutPaceSeconds(meters, seconds) })),
    },
    "documents-detail-walking-running": SESSIONS[0],
    "documents-detail-free-training": SESSIONS.find((artifact) => artifact.id === "doc-free"),
  };
}
