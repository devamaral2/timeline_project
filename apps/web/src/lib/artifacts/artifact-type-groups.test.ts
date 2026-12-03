import type { ArtifactDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { artifactTypeGroupsOf } from "./artifact-type-groups";

const item = (id: string, type: string) => ({ id, type }) as ArtifactDto;

describe("seções por tipo", () => {
  test("uma seção por tipo presente, na ordem dos tipos, e a ordem da API dentro de cada uma", () => {
    const groups = artifactTypeGroupsOf([item("a", "sleep"), item("b", "text"), item("c", "sleep"), item("d", "food")]);
    expect(groups.map((group) => [group.type, group.artifacts.map((artifact) => artifact.id)])).toEqual([
      ["text", ["b"]],
      ["food", ["d"]],
      ["sleep", ["a", "c"]],
    ]);
  });

  test("tipo que a ordem não conhece vai para o fim, um por seção, na ordem em que aparece", () => {
    const groups = artifactTypeGroupsOf([item("x", "quasar"), item("t", "text"), item("y", "nebula")]);
    expect(groups.map((group) => group.type)).toEqual(["text", "quasar", "nebula"]);
  });

  test("lista vazia não tem seção", () => {
    expect(artifactTypeGroupsOf([])).toEqual([]);
  });
});
