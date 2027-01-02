import type { ArtifactDto } from "@repo/contracts";
import { artifactViewSchema } from "@repo/contracts/schemas";
import { expect, test } from "vitest";
import { artifactViewOf } from "./artifact-view";

const saved = (type: "web_page" | "youtube_transcript", metadata?: object) =>
  artifactViewOf({ type, data: { body: "Texto.", ...(metadata ? { metadata } : {}) } } as unknown as ArtifactDto);

test.each(["web_page", "youtube_transcript"] as const)("%s mostra o autor, a data e o resumo que tem, e nada sem nenhum", (type) => {
  const full = saved(type, { author: "Ana Lima", publishedOn: "2026-12-30", summary: "O corte." });
  expect(artifactViewSchema.parse(full)).toEqual(full);
  expect(full?.blocks).toEqual([
    { type: "facts", dense: true, items: [{ label: "Autor", value: "Ana Lima" }, { label: "Publicado em", value: "30/12/2026" }] },
    { type: "section", style: "sub", title: "Resumo", children: [{ type: "text", style: "body", text: "O corte." }] },
  ]);
  expect(saved(type, { summary: "O corte." })?.blocks).toHaveLength(1);
  expect(saved(type)).toBeUndefined();
});
