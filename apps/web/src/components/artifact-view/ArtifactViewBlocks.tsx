"use client";

import type { ArtifactView, ViewAmount, ViewBlock, ViewColor } from "@repo/contracts";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { ICON_STROKE_WIDTH } from "@/components/tasks/task-visuals";
import styles from "./artifact-view.module.css";
import { BarsPlot, LinePlot } from "./plots";

/*
 * O tradutor do web para a tela em JSON (ADR 0074): um desenho por bloco, na gramatica dos artefatos. Os itens de um bloco
 * nao tem id e a tela chega inteira do servidor: a posicao e a identidade deles.
 */

const COLORS: Record<ViewColor, string> = {
  type: "var(--view-hue)",
  brand: "var(--brand)",
  sleep: "var(--sleep)",
  routine: "var(--routine)",
  warning: "var(--warning)",
  danger: "var(--destructive)",
  faint: "var(--faint)",
  ink: "var(--ink, var(--foreground))",
  "macro-protein": "var(--macro-protein)",
  "macro-carbs": "var(--macro-carbs)",
  "macro-fat": "var(--macro-fat)",
};

const tint = (color: ViewColor, rest: CSSProperties = {}): CSSProperties => ({ "--tint": COLORS[color], ...rest }) as CSSProperties;

type Of<T extends ViewBlock["type"]> = Extract<ViewBlock, { type: T }>;

function Amount({ amount }: { amount: ViewAmount }) {
  return amount.map(({ value, unit }, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
    <Pair key={index} value={value} unit={unit} />
  ));
}

function Pair({ value, unit }: { value: string; unit?: string }) {
  return <>{value}{unit ? <small>{unit}</small> : null}</>;
}

/** O valor que so se le inteiro com a frase do `say`; sem ela, o texto dele basta. */
const spoken = (say: string | undefined) => (say ? ({ role: "img", "aria-label": say } as const) : {});

function Figures({ block }: { block: Of<"figures"> }) {
  return (
    <div className={styles.figures} data-size={block.size}>
      <div className={styles.main}>
        <span className={styles.label}>{block.main.label}</span>
        <span className={styles.mainValue}><Amount amount={block.main.amount} /></span>
      </div>
      {block.side ? (
        <div className={styles.side} title={block.side.say} {...spoken(block.side.say)}>
          <span className={styles.label}>{block.side.label}</span>
          <span className={styles.sideValue}><Amount amount={block.side.amount} /></span>
        </div>
      ) : null}
    </div>
  );
}

function Progress({ block }: { block: Of<"progress"> }) {
  const bar = <div className={styles.progress} style={tint(block.color)} {...spoken(block.say)}><i style={{ width: `${block.percent}%` }} /></div>;
  if (!block.label) return bar;
  return (
    <div className={styles.meter}>
      <span className={styles.measureHead}><span>{block.label}</span>{block.value ? <strong>{block.value}</strong> : null}</span>
      {bar}
    </div>
  );
}

function Parts({ block }: { block: Of<"parts"> }) {
  const bar =
    block.bar === "none" ? null : (
      <div className={styles.partsBar} data-bar={block.bar} data-layout={block.layout} {...(block.say ? spoken(block.say) : { "aria-hidden": true })}>
        {/* biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade. */}
        {block.items.map((item, index) => (item.weight > 0 ? <i key={index} style={tint(item.color, { flexGrow: item.weight })} /> : null))}
      </div>
    );
  if (block.layout === "columns") {
    return (
      <div className={styles.columnsBlock}>
        {bar}
        <div className={styles.columns}>
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
            <div key={index} className={styles.column} style={tint(item.color)}>
              <span className={styles.columnName}><i />{item.label}</span>
              <span className={styles.columnLine}>
                <span className={styles.columnValue} {...spoken(item.say)}><Amount amount={item.amount} /></span>
                {item.share ? <span className={styles.columnShare}>{item.share}</span> : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      {bar}
      <ul className={styles.parts} data-dense={block.dense || undefined}>
        {block.items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
          <li key={index} style={tint(item.color)}>
            <span className={styles.partName}><i aria-hidden="true" />{item.label}{item.pill ? <span className={styles.pill}>{item.pill}</span> : null}</span>
            <span className={styles.partMeta}><strong><Amount amount={item.amount} /></strong><span>{item.share}</span></span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Facts({ block }: { block: Of<"facts"> }) {
  return (
    <dl className={styles.facts} data-dense={block.dense || undefined}>
      {block.items.map((item, index) => {
        const aside = item.aside ? <span className={styles.aside}>{item.aside}</span> : null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
          <div key={index}>
            <dt>{item.label}</dt>
            <dd>
              {item.asideFirst ? aside : null}
              <span>{item.value}</span>
              {item.asideFirst ? null : aside}
              {item.pill ? <span className={styles.pill}>{item.pill}</span> : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

type RowItem = Of<"rows">["items"][number];

function RowText({ item, strong }: { item: RowItem; strong: boolean }) {
  return (
    <span className={styles.rowText}>
      <span className={styles.rowTitle} data-strong={strong || undefined}>{item.title}</span>
      {item.note ? <span className={styles.rowNote}>{item.note}</span> : null}
    </span>
  );
}

function RowAmount({ item }: { item: RowItem }) {
  if (!item.amount) return null;
  return <span className={styles.rowAmount} {...spoken(item.amountSay)}><span><Amount amount={item.amount} /></span></span>;
}

/** O item que abre dentro da propria pagina; fechado, ja diz quanto tem dentro. */
function OpenableRow({ item }: { item: RowItem }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <>
      <button type="button" aria-expanded={open} className={styles.rowToggle} onClick={() => setOpen((value) => !value)}>
        <span className={styles.rowHead}><RowText item={item} strong /><RowAmount item={item} /></span>
        <span className={styles.chevron}><Chevron aria-hidden strokeWidth={ICON_STROKE_WIDTH} /></span>
      </button>
      {open ? (
        <div className={styles.rowDetail}>
          {item.detail?.map((part, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
            <div key={index}>
              <div className={styles.detailHead}><span>{part.title}</span><span>{part.note}</span></div>
              {/* biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade. */}
              <div className={styles.chips}>{part.chips.map((chip, chipIndex) => <span key={chipIndex}>{chip}</span>)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

function Rows({ block }: { block: Of<"rows"> }) {
  return (
    <ul className={styles.rows} data-size={block.size}>
      {block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
        <li key={index}>
          {item.detail && item.detail.length > 0 ? <OpenableRow item={item} /> : <div className={styles.row}><RowText item={item} strong={block.size === "lg"} /><RowAmount item={item} /></div>}
        </li>
      ))}
    </ul>
  );
}

function Table({ block }: { block: Of<"table"> }) {
  const bars = block.rows.some((row) => row.bar !== undefined);
  const [first, ...rest] = block.columns;
  return (
    <div className={styles.tableBox}>
      <table className={styles.table} data-plain={!bars || undefined} data-roomy={block.roomy || undefined}>
        <thead>
          <tr>
            <th scope="col">{first?.label}</th>
            {bars ? <td /> : null}
            {/* biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade. */}
            {rest.map((column, index) => <th key={index} scope="col">{column.hint ? <abbr title={column.hint}>{column.label}</abbr> : column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
            <tr key={index} data-faded={row.faded || undefined}>
              <th scope="row">{row.cells[0] ?? "—"}</th>
              {bars ? <td aria-hidden="true" className={styles.barCell}><span className={styles.cellBar}><i style={{ width: `${row.bar ?? 0}%` }} /></span></td> : null}
              {/* biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade. */}
              {rest.map((column, cell) => <td key={cell} data-strong={column.strong || undefined}>{row.cells[cell + 1] ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Ranges({ block }: { block: Of<"ranges"> }) {
  return (
    <ul className={styles.ranges}>
      {block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
        <li key={index}>
          <span className={styles.measureHead}><span>{item.label}</span><strong>{item.value}</strong></span>
          <span className={styles.range} aria-hidden="true"><i style={{ left: `${item.position}%` }} /></span>
          <span className={styles.rangeEnds}><span>mín {item.min}</span><span>máx {item.max}</span></span>
        </li>
      ))}
    </ul>
  );
}

function Scale({ block }: { block: Of<"scale"> }) {
  const steps = Array.from({ length: block.max }, (_, step) => step);
  return (
    <div>
      {block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
        <div key={index} className={styles.scaleRow}>
          <span>{item.label}</span>
          <span className={styles.segments} style={{ "--steps": block.max } as CSSProperties} role="img" aria-label={`${item.label}: ${item.value} de ${block.max}`}>
            {steps.map((step) => <span key={step}><i style={{ width: `${Math.round(100 * Math.min(1, Math.max(0, item.amount - step)))}%` }} /></span>)}
          </span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  );
}

function Route({ block }: { block: Of<"route"> }) {
  const start = block.points[0];
  const end = block.points[block.points.length - 1];
  if (!start || !end) return null;
  return (
    <div className={styles.route}>
      <svg viewBox={`0 0 ${block.width} ${block.height}`} role="img" aria-label={block.say ?? "Trajeto"}>
        <path d={`M${block.points.map(([x, y]) => `${x} ${y}`).join("L")}`} className={styles.routeLine} />
        <circle cx={start[0]} cy={start[1]} r="5" className={styles.routeStart} />
        <circle cx={end[0]} cy={end[1]} r="5" className={styles.routeEnd} />
      </svg>
    </div>
  );
}

const STATUS_CLASS = { pending: "text-sm text-muted-foreground", error: "text-sm text-destructive", info: "text-sm text-muted-foreground" } as const;
const STATUS_ROLE = { pending: "status", error: "alert", info: undefined } as const;

/** Um grupo com titulo: o fio, a contagem ou o selo ao lado dele. As telas do chat usam o mesmo. */
export function ViewSection({ style, title, count, badge, children }: Omit<Of<"section">, "type" | "children" | "say"> & { children: ReactNode }) {
  if (style === "sub") return <div><h4 className={styles.subHeading}>{title}</h4>{children}</div>;
  if (style === "head") {
    return (
      <section className={styles.headSection} aria-label={title}>
        <div className={styles.headLine}><h3 className={styles.headTitle}>{title}</h3>{badge ? <span className={styles.badge}>{badge}</span> : null}</div>
        {children}
      </section>
    );
  }
  if (style === "list") {
    return <section className={styles.listSection} aria-label={title}><h4 className={styles.listHeading}>{title}{count === undefined ? null : <span>{count}</span>}</h4>{children}</section>;
  }
  return <section className={styles.section} aria-label={title}><h3 className={styles.heading}>{title}</h3>{children}</section>;
}

function Block({ block }: { block: ViewBlock }): ReactNode {
  switch (block.type) {
    case "title":
      return <h2 className={styles.title} data-size={block.size}>{block.text}</h2>;
    case "figures":
      return <Figures block={block} />;
    case "progress":
      return <Progress block={block} />;
    case "stats":
      return (
        <ul className={styles.stats}>
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
            <li key={index} data-tone={item.tone}><b>{item.value}</b><span>{item.label}</span>{item.hint ? <span className={styles.statHint}>{item.hint}</span> : null}</li>
          ))}
        </ul>
      );
    case "parts":
      return <Parts block={block} />;
    case "facts":
      return <Facts block={block} />;
    case "rows":
      return <Rows block={block} />;
    case "pairs":
      return (
        <ul className={styles.pairs}>
          {/* biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade. */}
          {block.items.map((item, index) => <li key={index}><span>{item.label}</span><span className={styles.pairValue}>{item.value}</span></li>)}
        </ul>
      );
    case "steps":
      // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
      return <ol className={styles.steps}>{block.items.map((step, index) => <li key={index}>{step}</li>)}</ol>;
    case "table":
      return <Table block={block} />;
    case "ranges":
      return <Ranges block={block} />;
    case "scale":
      return <Scale block={block} />;
    case "route":
      return <Route block={block} />;
    case "bars":
      return <BarsPlot {...block} />;
    case "line":
      return <LinePlot {...block} />;
    case "text":
      return <p className={styles[`text_${block.style}`]}>{block.text}</p>;
    case "status":
      return <p role={STATUS_ROLE[block.tone]} className={STATUS_CLASS[block.tone]}>{block.text}</p>;
    case "section":
      return <ViewSection {...block}><ViewBlocks blocks={block.children} /></ViewSection>;
    case "group":
      return block.label ? <section className={styles.group} aria-label={block.label}><ViewBlocks blocks={block.children} /></section> : <div className={styles.group}><ViewBlocks blocks={block.children} /></div>;
    default: {
      // Um bloco de um servidor mais novo: o texto dele, se veio, em vez de derrubar a tela.
      const { say } = block as { say?: string };
      return say ? <p className={styles.text_body}>{say}</p> : null;
    }
  }
}

export function ViewBlocks({ blocks }: { blocks: readonly ViewBlock[] }) {
  // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade.
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

/** A tela inteira de um artefato. */
export function ArtifactViewScreen({ view }: { view: ArtifactView }) {
  return (
    <div className={styles.view} data-spacing={view.spacing} style={view.hue === undefined ? undefined : ({ "--hue": view.hue } as CSSProperties)} data-hued={view.hue !== undefined || undefined}>
      <ViewBlocks blocks={view.blocks} />
    </div>
  );
}
