export interface SleepData {
  /** Minutos totais de sono. */
  trackedSleepTime: number;
  /** Nota de 0 a 100. */
  score: number;
  /** O dia da noite, `AAAA-MM-DD`: o dia em que a pessoa acordou (a noite de 02/12 termina em 02/12). */
  date?: string;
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

/**
 * `POST /api/tasks/sleep-night`: a noite que o agente leu do relogio. So `date`, `trackedSleepTime` e `score` sao
 * obrigatorios; um campo que o relogio nao trouxe fica de fora, nunca inventado.
 */
export interface SleepNightInput extends Omit<SleepData, "date"> {
  /** O dia em que a pessoa acordou, `AAAA-MM-DD`. */
  date: string;
}

export interface SleepNightResult {
  taskId: string;
  artifactId: string;
  /** A tarefa "Dormir" nasceu agora. */
  taskCreated: boolean;
  /** O artefato da noite nasceu agora; `false`: a noite dessa data ja existia e foi atualizada. */
  artifactCreated: boolean;
}

/** A noite anterior que a leitura do artefato de Sono traz para o comparativo: a data (`AAAA-MM-DD`) e os dados dela. */
export interface SleepPreviousNight {
  date: string;
  data: SleepData;
}
