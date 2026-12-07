/**
 * O treino que o relógio registrou: um artefato por sessão, nos tipos `walking_running` (caminhada ou corrida na rua),
 * `treadmill` (esteira) e `free_training` (só frequência cardíaca). Não é o `training` (o treino montado na tarefa,
 * com os exercícios do catálogo). Só o `save_workout` do MCP escreve estes três (ADR 0035).
 */
export interface WorkoutSessionData {
  /** O início da sessão, ISO 8601 com o fuso. Junto do tipo, é a identidade do treino. */
  startedAt: string;
  /** O fim da sessão. Ausente, é o início mais a duração. */
  finishedAt?: string;
  durationSeconds: number;
  calories?: number;
  avgHeartRateBpm?: number;
  maxHeartRateBpm?: number;
  minHeartRateBpm?: number;
  /** Segundos por faixa de frequência cardíaca, seis valores: abaixo da zona 1 e, depois, de Z1 a Z5. */
  hrZoneSeconds?: number[];
  /** Efeito do treino, de 0 a 5. */
  aerobicTrainingEffect?: number;
  anaerobicTrainingEffect?: number;
  trainingLoad?: number;
  /** O arquivo do relógio de onde os números saíram, como `Zepp20270302070000.fit`. */
  sourceFile?: string;
}

/** Uma medida com a média e os extremos da sessão. */
export interface WorkoutRange {
  average: number;
  min: number;
  max: number;
}

/** Um trecho da sessão (a volta do relógio): em geral 1 km, e o último com o que sobrou. */
export interface WorkoutSplit {
  distanceMeters: number;
  durationSeconds: number;
  heartRateBpm?: number;
  calories?: number;
  /** Passos por minuto (não passadas por perna). */
  cadenceSpm?: number;
}

export interface TreadmillData extends WorkoutSessionData {
  distanceMeters?: number;
  avgSpeedKmh?: number;
  maxSpeedKmh?: number;
  /** Passos por minuto (não passadas por perna). */
  cadenceSpm?: number;
  maxCadenceSpm?: number;
  steps?: number;
  strideLengthMeters?: number;
  groundContactMs?: WorkoutRange;
  verticalOscillationCm?: WorkoutRange;
  verticalRatioPercent?: WorkoutRange;
  splits?: WorkoutSplit[];
}

export interface WalkingRunningData extends TreadmillData {
  /** Diz o nome do treino: "Caminhada" ou "Corrida". */
  activity: "walking" | "running";
  /** O trajeto do GPS como pares `[latitude, longitude]`, já reduzido (até 200 pontos). */
  route?: [number, number][];
}

export type FreeTrainingData = WorkoutSessionData;

/** O corpo de `POST /api/tasks/workout`: o tipo e os dados da sessão. */
export type WorkoutSessionInput =
  | ({ type: "walking_running" } & WalkingRunningData)
  | ({ type: "treadmill" } & TreadmillData)
  | ({ type: "free_training" } & FreeTrainingData);

export interface WorkoutSessionResult {
  artifactId: string;
  taskId: string;
  artifactCreated: boolean;
  taskCreated: boolean;
}
