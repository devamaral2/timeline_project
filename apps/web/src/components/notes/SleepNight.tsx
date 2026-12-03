import type { SleepData } from "@repo/contracts";
import { sleepNightOf, type SleepComparison } from "@/lib/artifacts/sleep-night";
import { formatMinutes } from "@/lib/tasks/task-detail-format";
import { Duration } from "./Duration";
import styles from "./sleep-night.module.css";

/** O título da noite ("Quarta, 2 de dezembro · 01:44 → 05:01"). Noite sem data nem horários não tem. */
export function SleepNightTitle({ comparison }: { comparison: SleepComparison }) {
  if (comparison.title === null) return null;
  return <h2 className={styles.nightTitle}>{comparison.title}</h2>;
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

/**
 * "Estágios do sono": a barra proporcional e, abaixo, cada estágio com duração e percentual; o que mudou 5 min ou mais
 * desde a noite anterior leva a pílula com a direção e os dois valores. Sem estágio com minutos, nada.
 */
export function SleepStages({ data, comparison }: { data: SleepData; comparison: SleepComparison }) {
  const { stages } = sleepNightOf(data);
  if (stages.length === 0) return null;
  const deltaOf = (key: string) => comparison.stageDeltas.find((delta) => delta.key === key)?.text;
  return (
    <section aria-labelledby="sleep-stages-title" className={styles.section}>
      <h3 id="sleep-stages-title" className={styles.heading}>Estágios do sono</h3>
      <div className={styles.stageBar} aria-hidden="true">
        {stages.map((stage) => <i key={stage.key} data-stage={stage.key} style={{ flexGrow: stage.minutes }} />)}
      </div>
      <ul className={styles.stageList}>
        {stages.map((stage) => (
          <li key={stage.key} className={styles.stageRow}>
            <span className={styles.stageName} data-stage={stage.key}>
              <i aria-hidden="true" />{stage.label}
              {deltaOf(stage.key) ? <span className={styles.deltaPill}>{deltaOf(stage.key)}</span> : null}
            </span>
            <span className={styles.stageMeta}><strong>{stage.duration}</strong><span>{stage.share}%</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * "Sinais da noite": deitou, acordou, FC de repouso e despertares, só os informados, e junto da FC e dos despertares o
 * valor da noite anterior quando ela o informa. Sem nenhum sinal, nada.
 */
export function SleepSignals({ data, comparison }: { data: SleepData; comparison: SleepComparison }) {
  const { signals } = sleepNightOf(data);
  if (signals.length === 0) return null;
  return (
    <section aria-labelledby="sleep-signals-title" className={styles.section}>
      <h3 id="sleep-signals-title" className={styles.heading}>Sinais da noite</h3>
      <dl className={styles.facts}>
        {signals.map((signal) => (
          <div key={signal.name} className={styles.fact}>
            <dt>{signal.name}</dt>
            <dd>
              <span>{signal.value}</span>
              {signal.name === "FC de repouso" && comparison.previousHeartRate ? <span className={styles.previousValue}>{comparison.previousHeartRate}</span> : null}
              {signal.name === "Despertares" && comparison.previousAwakenings ? <span className={styles.deltaPill}>{comparison.previousAwakenings}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** "Comparando com 01/12 (3h 19min, nota 40).": com qual noite as pílulas e os valores de ontem se comparam. */
export function SleepComparisonNote({ comparison }: { comparison: SleepComparison }) {
  if (comparison.sentence === null) return null;
  return <p className={styles.comparison}>{comparison.sentence}</p>;
}
