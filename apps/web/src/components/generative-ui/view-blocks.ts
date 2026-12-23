import type { ViewBlock } from "@repo/contracts";
import type { PropsOf } from "@repo/generative-ui";
import { BRAND_HUE, partColorsOf } from "@repo/generative-ui/view";
import { childrenProps, formatNumber, listOf, numberOf, pointsOf, textOf, toneOf } from "./values";

/*
 * O que o agente desenha no chat, em blocos de artefato (ADR 0074): um numero, um grafico ou uma tabela na conversa e o
 * mesmo desenho de um artefato aberto.
 */
type Block<T extends ViewBlock["type"]> = Extract<ViewBlock, { type: T }>;

export function statsBlock(props: Partial<PropsOf<"Stats">>): Block<"stats"> | null {
  const items = childrenProps<PropsOf<"Stat">>(props.items).map((stat) => {
    const tone = toneOf(stat.tone);
    const hint = textOf(stat.hint);
    return {
      label: textOf(stat.label),
      value: typeof stat.value === "number" ? formatNumber(stat.value) : textOf(stat.value),
      ...(hint ? { hint } : {}),
      ...(tone === "neutral" ? {} : { tone }),
    };
  });
  return items.length > 0 ? { type: "stats", items } : null;
}

/** Sem tipo, a cor `type` do chat e a da marca. */
const PART_COLORS = partColorsOf(BRAND_HUE);

export function partsBlock(props: Partial<PropsOf<"Breakdown">>): Block<"parts"> | null {
  const slices = childrenProps<PropsOf<"Slice">>(props.slices).flatMap((slice) => {
    const value = numberOf(slice.value);
    return value !== null && value > 0 ? [{ label: textOf(slice.label), value }] : [];
  });
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (total === 0) return null;
  return {
    type: "parts",
    layout: "rows",
    bar: "thin",
    items: slices.map(({ label, value }, index) => ({
      label, weight: value, color: PART_COLORS[index] ?? "faint", amount: [{ value: formatNumber(value, props.unit) }], share: `${Math.round((value / total) * 100)}%`,
    })),
  };
}

export function meterBlock(props: Partial<PropsOf<"Meter">>): Block<"progress"> | null {
  const value = numberOf(props.value);
  const max = numberOf(props.max);
  if (value === null || max === null || max <= 0) return null;
  return { type: "progress", label: textOf(props.label), value: `${formatNumber(value)} de ${formatNumber(max, props.unit)}`, percent: Math.min(100, Math.max(0, (value / max) * 100)), color: "brand" };
}

export function plotBlock(type: "bars" | "line", props: Partial<PropsOf<"BarChart">>): Block<"bars" | "line"> | null {
  const items = pointsOf(props.labels, props.values).map(({ label, value }) => ({ label, value, text: formatNumber(value, props.unit) }));
  const goal = numberOf(props.goal);
  return items.length > 0 ? { type, items, ...(goal === null ? {} : { goal: { value: goal, text: formatNumber(goal, props.unit) } }) } : null;
}

export function tableBlock(props: Partial<PropsOf<"Table">>): Block<"table"> | null {
  const columns = listOf(props.columns).map((column) => ({ label: textOf(column) }));
  if (columns.length === 0) return null;
  const rows = listOf(props.rows).map((row) => ({ cells: listOf(row).map((cell) => (typeof cell === "number" ? formatNumber(cell) : textOf(cell))) }));
  return { type: "table", roomy: true, columns, rows };
}
