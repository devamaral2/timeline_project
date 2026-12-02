import { describe, expect, test } from "vitest";
import type { ArtifactDto } from "@repo/contracts";
import { artifactBucketKeyOf, artifactBucketsOf } from "./artifact-buckets";

// 14 set 2026 é segunda-feira; a semana vai de domingo 13 a sábado 19.
const NOW = new Date("2026-09-14T10:00:00-03:00");

function artifact(id: string, updatedAt: string): ArtifactDto {
  return { id, updatedAt } as ArtifactDto;
}

describe("artifactBucketKeyOf", () => {
  test.each([
    ["2026-09-14T08:00:00-03:00", "today"],
    ["2026-09-13T23:00:00-03:00", "yesterday"],
    ["2026-09-16T09:00:00-03:00", "week"],
    ["2026-09-12T09:00:00-03:00", "older"],
    ["2026-08-01T09:00:00-03:00", "older"],
  ] as const)("%s cai em %s", (updatedAt, bucket) => {
    expect(artifactBucketKeyOf(artifact("a", updatedAt), NOW)).toBe(bucket);
  });
});

describe("artifactBucketsOf", () => {
  test("devolve só as seções com itens, na ordem do tempo, preservando a ordem recebida", () => {
    const items = [
      artifact("hoje-1", "2026-09-14T09:00:00-03:00"),
      artifact("ontem", "2026-09-13T09:00:00-03:00"),
      artifact("hoje-2", "2026-09-14T08:00:00-03:00"),
      artifact("semana", "2026-09-17T09:00:00-03:00"),
      artifact("antigo", "2026-09-10T09:00:00-03:00"),
    ];

    const buckets = artifactBucketsOf(items, NOW);

    expect(buckets.map((bucket) => bucket.key)).toEqual(["today", "yesterday", "week", "older"]);
    expect(buckets.map((bucket) => bucket.title)).toEqual(["Hoje", "Ontem", "Esta semana", "Anteriores"]);
    expect(buckets.map((bucket) => bucket.artifacts.map((item) => item.id))).toEqual([
      ["hoje-1", "hoje-2"],
      ["ontem"],
      ["semana"],
      ["antigo"],
    ]);
  });

  test("sem artefatos, não há seção nenhuma", () => {
    expect(artifactBucketsOf([], NOW)).toEqual([]);
  });
});
