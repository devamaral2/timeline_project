"use client";

import type { ViewBlock } from "@repo/contracts";
import { useState } from "react";
import styles from "./artifact-view.module.css";

type PlotProps = Pick<Extract<ViewBlock, { type: "bars" }>, "items" | "goal">;

/** A tabela dos mesmos numeros, para quem ouve a tela em vez de ve-la. */
function PlotTable({ items }: PlotProps) {
  return (
    <table className="sr-only">
      <tbody>
        {items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: dois pontos podem ter o mesmo rotulo; a posicao e a identidade.
          <tr key={index}><th scope="row">{item.label}</th><td>{item.text}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** Barras a partir do zero, com o valor em cima de cada uma e a meta como um fio tracejado. Valor negativo fica no zero. */
export function BarsPlot({ items, goal }: PlotProps) {
  if (items.length === 0) return null;
  const top = Math.max(...items.map((item) => item.value), goal?.value ?? 0) || 1;
  const share = (value: number) => `${(Math.max(0, value) / top) * 100}%`;
  // Com muitas barras os valores se atropelariam: so o maior e o ultimo ficam escritos (a tabela tem todos).
  const highest = items.reduce((best, item, index) => (item.value > (items[best]?.value ?? 0) ? index : best), 0);
  const written = (index: number) => items.length <= 8 || index === highest || index === items.length - 1;
  return (
    <figure className={styles.plot}>
      <div className={styles.bars} aria-hidden>
        {goal && goal.value > 0 ? <span className={styles.goalLine} style={{ bottom: share(goal.value) }} /> : null}
        {items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: idem.
          <div key={index} className={styles.bar} title={`${item.label}: ${item.text}`}>
            <span className={styles.barFill} style={{ height: share(item.value) }}>{written(index) ? <span className={styles.barValue}>{item.text}</span> : null}</span>
          </div>
        ))}
      </div>
      {/* biome-ignore lint/suspicious/noArrayIndexKey: idem. */}
      <div className={styles.barLabels} aria-hidden>{items.map((item, index) => <span key={index}>{item.label}</span>)}</div>
      {goal ? <figcaption className={styles.goalText}>Meta: {goal.text}</figcaption> : null}
      <PlotTable items={items} />
    </figure>
  );
}

const WIDTH = 356;
const HEIGHT = 120;
const PAD = 8;

/**
 * Linha de uma serie so, na faixa dos proprios valores (uma tendencia pequena sumiria a partir do zero). Passar o dedo ou o
 * ponteiro mostra o ponto; em repouso, a legenda diz o ultimo.
 */
export function LinePlot({ items, goal }: PlotProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const last = items.length - 1;
  const current = Math.min(picked ?? last, last);
  const active = items[current];
  const first = items[0];
  if (!active || !first) return null;
  const all = [...items.map((item) => item.value), ...(goal ? [goal.value] : [])];
  const low = Math.min(...all);
  const span = Math.max(...all) - low || 1;
  const x = (index: number) => (last === 0 ? WIDTH / 2 : PAD + (index / last) * (WIDTH - PAD * 2));
  const y = (value: number) => PAD + (1 - (value - low) / span) * (HEIGHT - PAD * 2);
  return (
    <figure className={styles.plot}>
      <p className={styles.measureHead} aria-hidden><span>{active.label}</span><strong>{active.text}</strong></p>
      <svg
        className={styles.line}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-hidden
        onPointerMove={(pointer) => {
          const box = pointer.currentTarget.getBoundingClientRect();
          const at = ((pointer.clientX - box.left) / box.width) * WIDTH;
          setPicked(Math.max(0, Math.min(last, Math.round(((at - PAD) / (WIDTH - PAD * 2)) * last))));
        }}
        onPointerLeave={() => setPicked(null)}
      >
        {goal ? <line className={styles.goalStroke} x1={0} x2={WIDTH} y1={y(goal.value)} y2={y(goal.value)} /> : null}
        <line className={styles.cursor} x1={x(current)} x2={x(current)} y1={0} y2={HEIGHT} />
        <polyline className={styles.stroke} points={items.map((item, index) => `${x(index)},${y(item.value)}`).join(" ")} />
        <circle className={styles.point} cx={x(current)} cy={y(active.value)} r={5} />
      </svg>
      <div className={styles.lineEnds} aria-hidden><span>{first.label}</span>{last > 0 ? <span>{items[last]?.label}</span> : null}</div>
      {goal ? <figcaption className={styles.goalText}>Meta: {goal.text}</figcaption> : null}
      <PlotTable items={items} />
    </figure>
  );
}
