import type { SavedContentMetadata } from "@repo/contracts";

/** Os tetos que a API aceita (`savedContentMetadataSchema` em `@repo/contracts/schemas`). */
export const AUTHOR_MAX = 200;
export const SUMMARY_MAX = 5000;

export function oneLine(text: string | null | undefined, max: number): string | undefined {
  const value = text?.replace(/\s+/g, " ").trim().slice(0, max).trim();
  return value || undefined;
}

/** O dia (`AAAA-MM-DD`) de uma data ISO da página; qualquer outro formato, ou um dia que não existe, fica de fora. */
export function dayOf(text: string | null | undefined): string | undefined {
  const day = /^\s*(\d{4}-\d{2}-\d{2})(?!\d)/.exec(text ?? "")?.[1];
  if (!day) return undefined;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? day : undefined;
}

/** Só os campos que têm valor; `undefined` sem nenhum. */
export function metadataOf(fields: { author?: string; publishedOn?: string; summary?: string }): SavedContentMetadata | undefined {
  const author = oneLine(fields.author, AUTHOR_MAX);
  const publishedOn = dayOf(fields.publishedOn);
  const summary = fields.summary?.trim().slice(0, SUMMARY_MAX).trim();
  const metadata: SavedContentMetadata = {
    ...(author ? { author } : {}),
    ...(publishedOn ? { publishedOn } : {}),
    ...(summary ? { summary } : {}),
  };
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}
