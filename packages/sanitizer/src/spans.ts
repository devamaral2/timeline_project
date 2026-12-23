/**
 * Onde a mascara troca: os achados de um conjunto de padroes, em todas as vistas, em posicoes do texto original.
 */
import type { Detector, Finding, MaskKind } from "./detectors";
import { jsonEscapeSpans, type View } from "./view";

export const maskOf = (kind: MaskKind): string => `[REDACTED:${kind}]`;

/** O escape de JSON que cobre a posicao `position` sem comecar nela, ou `undefined`: ali um trecho cortaria o escape ao meio. */
function escapeAround(escapes: readonly (readonly [number, number])[], position: number): readonly [number, number] | undefined {
  let low = 0;
  let high = escapes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [from, to] = escapes[middle] as readonly [number, number];
    if (position <= from) high = middle - 1;
    else if (position >= to) low = middle + 1;
    else return escapes[middle];
  }
  return undefined;
}

/** Os achados, do primeiro ao ultimo, com os que se cruzam juntados num so. */
export function maskedSpans(text: string, views: readonly View[], detectors: readonly Detector[]): Finding[] {
  const found = views
    .flatMap((view) =>
      detectors.flatMap((detector, priority) =>
        detector.find(view.text).map((item) => ({ kind: item.kind, start: view.start(item.start), end: view.end(item.end - 1), priority })),
      ),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end);
  if (found.length === 0) return [];
  const escapes = jsonEscapeSpans(text);
  const merged: typeof found = [];
  for (const item of found) {
    const start = escapeAround(escapes, item.start)?.[0] ?? item.start;
    const end = escapeAround(escapes, item.end)?.[1] ?? item.end;
    const last = merged[merged.length - 1];
    if (!last || start >= last.end) {
      merged.push({ ...item, start, end });
      continue;
    }
    last.end = Math.max(last.end, end);
    if (item.priority < last.priority) Object.assign(last, { kind: item.kind, priority: item.priority });
  }
  return merged;
}
