import type { SleepData } from "@repo/contracts";
import { formatMinutes } from "@/lib/tasks/task-detail-format";
import styles from "./sleep-night.module.css";

/** Horas e minutos com a unidade miúda: 3 h 15 min. */
function Duration({ minutes }: { minutes: number }) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return (
    <>
      {hours ? <>{hours}<small>h</small></> : null}
      {rest || !hours ? <>{hours ? String(rest).padStart(2, "0") : rest}<small>min</small></> : null}
    </>
  );
}

/** As métricas principais da noite: a pontuação (0–100) e o tempo registrado, com a barra fina da pontuação. */
export function SleepFigures({ data }: { data: SleepData }) {
  const score = Math.min(100, Math.max(0, data.score));
  return (
    <>
      <div className={styles.figures}>
        <div className={styles.bigNumber}>
          <span className={styles.label}>Pontuação do sono</span>
          <span className={styles.bigValue}>{data.score}<small>de 100</small></span>
        </div>
        <div role="img" aria-label={`Tempo registrado: ${formatMinutes(data.trackedSleepTime)}`} title={`Tempo registrado: ${formatMinutes(data.trackedSleepTime)}`} className={styles.metric}>
          <span className={styles.label}>Tempo registrado</span>
          <span className={styles.metricValue}><Duration minutes={data.trackedSleepTime} /></span>
        </div>
      </div>
      <div className={styles.scoreBar} role="img" aria-label={`Pontuação do sono: ${data.score} de 100`}><i style={{ width: `${score}%` }} /></div>
    </>
  );
}

type StageKey = "deep" | "light" | "rem" | "awake";

const STAGES: { key: StageKey; label: string; minutes: (data: SleepData) => number | undefined }[] = [
  { key: "deep", label: "Profundo", minutes: (data) => data.deepMinutes },
  { key: "light", label: "Leve", minutes: (data) => data.lightMinutes },
  { key: "rem", label: "REM", minutes: (data) => data.remMinutes },
  { key: "awake", label: "Acordado", minutes: (data) => data.awakeMinutes },
];

/** Estágios com minutos informados, na ordem fixa da noite, com a parte de cada um no total dos estágios. */
function stagesOf(data: SleepData) {
  const informed = STAGES.flatMap(({ key, label, minutes }) => {
    const value = minutes(data);
    return value === undefined ? [] : [{ key, label, minutes: value }];
  });
  const total = informed.reduce((sum, stage) => sum + stage.minutes, 0);
  return informed.map((stage) => ({ ...stage, share: total > 0 ? Math.round((stage.minutes / total) * 100) : 0 }));
}

/** "Estágios do sono": a barra proporcional e, abaixo, cada estágio com duração e percentual. Sem estágio informado, nada. */
export function SleepStages({ data }: { data: SleepData }) {
  const stages = stagesOf(data);
  if (stages.length === 0) return null;
  return (
    <section aria-labelledby="sleep-stages-title" className={styles.section}>
      <h3 id="sleep-stages-title" className={styles.heading}>Estágios do sono</h3>
      <div className={styles.stageBar} aria-hidden="true">
        {stages.map((stage) => <i key={stage.key} data-stage={stage.key} style={{ flexGrow: stage.minutes }} />)}
      </div>
      <ul className={styles.stageList}>
        {stages.map((stage) => (
          <li key={stage.key} className={styles.stageRow}>
            <span className={styles.stageName} data-stage={stage.key}><i aria-hidden="true" />{stage.label}</span>
            <span className={styles.stageMeta}><strong>{formatMinutes(stage.minutes)}</strong><span>{stage.share}%</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Sinais da noite": deitou, acordou, FC de repouso e despertares, só os informados. Sem nenhum, nada. */
export function SleepSignals({ data }: { data: SleepData }) {
  const facts: { name: string; value: string }[] = [];
  if (data.bedtime !== undefined) facts.push({ name: "Deitou", value: data.bedtime });
  if (data.wakeTime !== undefined) facts.push({ name: "Acordou", value: data.wakeTime });
  if (data.restingHeartRateBpm !== undefined) facts.push({ name: "FC de repouso", value: `${data.restingHeartRateBpm} bpm` });
  if (data.awakenings !== undefined) facts.push({ name: "Despertares", value: String(data.awakenings) });
  if (facts.length === 0) return null;
  return (
    <section aria-labelledby="sleep-signals-title" className={styles.section}>
      <h3 id="sleep-signals-title" className={styles.heading}>Sinais da noite</h3>
      <dl className={styles.facts}>
        {facts.map((fact) => (
          <div key={fact.name} className={styles.fact}><dt>{fact.name}</dt><dd>{fact.value}</dd></div>
        ))}
      </dl>
    </section>
  );
}
