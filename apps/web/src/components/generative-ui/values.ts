/**
 * O que chega aos desenhos e texto de um modelo: o parser confere nomes e campos obrigatorios, mas deixa passar um tipo
 * trocado e, enquanto a resposta chega, uma lista pela metade. Aqui cada valor vira o que o desenho espera.
 */

export type Tone = "neutral" | "good" | "warn" | "bad";

export function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

export function numberOf(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
}

export function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** As propriedades de cada componente filho de uma lista (`Stat` em `Stats`); o que nao e componente cai fora. */
export function childrenProps<P>(value: unknown): Partial<P>[] {
  return listOf(value).flatMap((child) => {
    const props = child && typeof child === "object" && "props" in child ? child.props : null;
    return props && typeof props === "object" ? [props as Partial<P>] : [];
  });
}

const TONES: readonly unknown[] = ["good", "warn", "bad"];

export function toneOf(value: unknown): Tone {
  return TONES.includes(value) ? (value as Tone) : "neutral";
}

const numberFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

export function formatNumber(value: number, unit?: unknown): string {
  const suffix = textOf(unit);
  return suffix ? `${numberFormat.format(value)} ${suffix}` : numberFormat.format(value);
}

/** Os pares de um grafico: so entra o rotulo que tem um numero. */
export function pointsOf(labels: unknown, values: unknown): { label: string; value: number }[] {
  const numbers = listOf(values);
  return listOf(labels).flatMap((label, index) => {
    const value = numberOf(numbers[index]);
    return value === null ? [] : [{ label: textOf(label), value }];
  });
}

/** So endereco http(s): um `javascript:` escrito pelo modelo nunca vira link. */
export function webUrl(value: unknown): string | null {
  const raw = textOf(value);
  if (!/^https?:\/\//i.test(raw)) return null;
  return URL.canParse(raw) ? raw : null;
}
