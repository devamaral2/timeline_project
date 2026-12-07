import type { FreeTrainingData, TreadmillData, WalkingRunningData } from "@repo/contracts";
import type { WorkoutSessionArtifactType } from "@repo/contracts/artifact-types";
import type { ReactNode } from "react";
import { WORKOUT_ROUTE_BOX, workoutViewOf, type WorkoutView } from "@/lib/artifacts/workout-session";
import styles from "./workout-session.module.css";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={styles.section}>
      <h3 className={styles.heading}>{title}</h3>
      {children}
    </section>
  );
}

function Route({ route }: { route: NonNullable<WorkoutView["route"]> }) {
  return (
    <div className={styles.route}>
      <svg viewBox={`0 0 ${WORKOUT_ROUTE_BOX.width} ${WORKOUT_ROUTE_BOX.height}`} role="img" aria-label="Trajeto do GPS, da largada à chegada">
        <path d={route.path} className={styles.routeLine} />
        <circle cx={route.start[0]} cy={route.start[1]} r="5" className={styles.routeStart} />
        <circle cx={route.end[0]} cy={route.end[1]} r="5" className={styles.routeEnd} />
      </svg>
    </div>
  );
}

function Splits({ rows }: { rows: WorkoutView["splits"] }) {
  const dash = (value: string | null) => value ?? "—";
  return (
    <table className={styles.splits}>
      <thead>
        <tr>
          <th scope="col">Trecho</th>
          <td />
          <th scope="col">Ritmo</th>
          <th scope="col">FC</th>
          <th scope="col">kcal</th>
          <th scope="col"><abbr title="Cadência, passos por minuto">Cad.</abbr></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.order} data-partial={row.partial || undefined}>
            <th scope="row">{row.label}</th>
            <td aria-hidden="true" className={styles.speedCell}><span className={styles.speed}><i style={{ width: `${row.speed}%` }} /></span></td>
            <td className={styles.pace}>{row.pace}</td>
            <td>{dash(row.heartRate)}</td>
            <td>{dash(row.calories)}</td>
            <td>{dash(row.cadence)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Zones({ zones }: { zones: WorkoutView["zones"] }) {
  return (
    <>
      <div className={styles.zoneBar} aria-hidden="true">
        {zones.filter((zone) => zone.seconds > 0).map((zone) => <i key={zone.zone} data-zone={zone.zone} style={{ flexGrow: zone.seconds }} />)}
      </div>
      <ul className={styles.rows}>
        {zones.map((zone) => (
          <li key={zone.zone} className={styles.zoneRow}>
            <span className={styles.zoneName} data-zone={zone.zone}><i aria-hidden="true" />Z{zone.zone}</span>
            <span className={styles.zoneMeta}><strong>{zone.time ?? "—"}</strong><span>{zone.percent}</span></span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * O treino do relógio no detalhe do artefato (ADR 0035): a data e o horário, o número principal, três métricas e as
 * seções que o relógio informou. Caminhada ou corrida, esteira e treino livre usam a mesma tela; o que muda é o dado.
 */
export function WorkoutSession({ type, data }: { type: WorkoutSessionArtifactType; data: WalkingRunningData | TreadmillData | FreeTrainingData }) {
  const view = workoutViewOf(type, data);
  return (
    <div className={styles.session} data-workout={type}>
      <div className={styles.lead}>
        <h2 className={styles.title}>{view.title}</h2>
        <div className={styles.figures}>
          <div className={styles.bigNumber}>
            <span className={styles.label}>{view.headline.label}</span>
            <span className={styles.bigValue}>{view.headline.value}{view.headline.unit ? <small>{view.headline.unit}</small> : null}</span>
          </div>
          {view.side ? (
            <div className={styles.metric}>
              <span className={styles.label}>{view.side.label}</span>
              <span className={styles.metricValue}>{view.side.value}</span>
            </div>
          ) : null}
        </div>
        {view.stats.length > 0 ? (
          <ul className={styles.stats}>
            {view.stats.map((stat) => <li key={stat.label}><b>{stat.value}</b><span>{stat.label}</span></li>)}
          </ul>
        ) : null}
      </div>

      {view.route ? <Section title="Trajeto"><Route route={view.route} /></Section> : null}
      {view.splits.length > 0 ? <Section title="Parciais"><Splits rows={view.splits} /></Section> : null}
      {view.form.length > 0 ? (
        <Section title="Forma da corrida">
          <ul className={styles.rows}>
            {view.form.map((row) => (
              <li key={row.name} className={styles.formRow}>
                <span className={styles.formHead}><span>{row.name}</span><strong>{row.value}</strong></span>
                <span className={styles.range} aria-hidden="true"><i style={{ left: `${row.position}%` }} /></span>
                <span className={styles.formEnds}><span>mín {row.min}</span><span>máx {row.max}</span></span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {view.zones.length > 0 ? <Section title="Zonas de FC"><Zones zones={view.zones} /></Section> : null}
      {view.signals.length > 0 ? (
        <Section title="Sinais do treino">
          <dl className={styles.facts}>
            {view.signals.map((signal) => (
              <div key={signal.name} className={styles.fact}>
                <dt>{signal.name}</dt>
                <dd>{signal.aside ? <span className={styles.aside}>{signal.aside}</span> : null}<span>{signal.value}</span></dd>
              </div>
            ))}
          </dl>
        </Section>
      ) : null}
      {view.effect ? (
        <Section title="Efeito do treino">
          <div>
            {view.effect.rows.map((row) => (
              <div key={row.name} className={styles.effectRow}>
                <span>{row.name}</span>
                <span className={styles.segments} role="img" aria-label={`${row.name}: ${row.value} de 5`}>
                  {[0, 1, 2, 3, 4].map((step) => <span key={step}><i style={{ width: `${Math.round(100 * Math.min(1, Math.max(0, row.amount - step)))}%` }} /></span>)}
                </span>
                <strong>{row.value}</strong>
              </div>
            ))}
          </div>
          {view.effect.load === null ? null : (
            <dl className={styles.facts}>
              <div className={styles.fact}><dt>Carga do treino</dt><dd><span>{view.effect.load}</span></dd></div>
            </dl>
          )}
        </Section>
      ) : null}
    </div>
  );
}
