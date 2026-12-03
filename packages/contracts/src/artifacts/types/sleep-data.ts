export interface SleepData {
  /** Minutos totais de sono. */
  trackedSleepTime: number;
  /** Nota de 0 a 100. */
  score: number;
  /** Horario em que deitou (ex.: "01:44"). */
  bedtime?: string;
  /** Horario em que acordou (ex.: "05:01"). */
  wakeTime?: string;
  /** Minutos de sono profundo (>= 0). */
  deepMinutes?: number;
  /** Minutos de sono leve (>= 0). */
  lightMinutes?: number;
  /** Minutos de sono REM (>= 0). */
  remMinutes?: number;
  /** Minutos acordado durante a noite (>= 0). */
  awakeMinutes?: number;
  /** Frequencia cardiaca de repouso, em bpm (> 0). */
  restingHeartRateBpm?: number;
  /** Numero de despertares (inteiro >= 0). */
  awakenings?: number;
}
