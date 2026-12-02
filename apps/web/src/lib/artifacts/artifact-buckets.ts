import type { ArtifactDto } from "@repo/contracts";
import { dayKeyOf, shiftDayKey, weekOf } from "@repo/timeline";

/**
 * As seções da lista de Artefatos, por recência: Hoje, Ontem, Esta semana e
 * Anteriores. A data usada é a de atualização do artefato, a mesma que ordena a
 * resposta da API. A semana começa no domingo, como no resto da timeline.
 */
export type ArtifactBucketKey = "today" | "yesterday" | "week" | "older";

export interface ArtifactBucket {
  key: ArtifactBucketKey;
  title: string;
  artifacts: ArtifactDto[];
}

const TITLES: Record<ArtifactBucketKey, string> = {
  today: "Hoje",
  yesterday: "Ontem",
  week: "Esta semana",
  older: "Anteriores",
};

/** A seção de um artefato. Função pura: quem chama passa o `now`. */
export function artifactBucketKeyOf(artifact: ArtifactDto, now: Date): ArtifactBucketKey {
  const dayKey = dayKeyOf(new Date(artifact.updatedAt));
  const todayKey = dayKeyOf(now);
  if (dayKey === todayKey) return "today";
  if (dayKey === shiftDayKey(todayKey, -1)) return "yesterday";
  return new Set(weekOf(todayKey)).has(dayKey) ? "week" : "older";
}

/** As seções não vazias, na ordem do tempo, preservando a ordem recebida da API dentro de cada uma. */
export function artifactBucketsOf(artifacts: readonly ArtifactDto[], now: Date): ArtifactBucket[] {
  const keys: ArtifactBucketKey[] = ["today", "yesterday", "week", "older"];
  return keys
    .map((key) => ({ key, title: TITLES[key], artifacts: artifacts.filter((artifact) => artifactBucketKeyOf(artifact, now) === key) }))
    .filter((bucket) => bucket.artifacts.length > 0);
}
