import type { ArtifactDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPE_ORDER } from "./artifact-model";
import { allArtifactTypeGroupsOf, artifactTypeGroupsOf, initialPanelOf, openPanelOf, openTypeOf, SAVED_KEY, savedArtifactsOf } from "./artifact-type-groups";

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
  test("a faixa tem todos os tipos, na ordem, tambem os sem artefato, e no fim os que a ordem nao conhece", () => {
    const groups = allArtifactTypeGroupsOf([item("a", "sleep"), item("x", "quasar"), item("b", "sleep")]);
    expect(groups.map((group) => group.type)).toEqual([...ARTIFACT_TYPE_ORDER, "quasar"]);
    expect(groups.find((group) => group.type === "sleep")?.artifacts.map((artifact) => artifact.id)).toEqual(["a", "b"]);
    expect(groups.find((group) => group.type === "text")?.artifacts).toEqual([]);
  });

  test("sem nada salvo a tela abre no primeiro tipo que tem artefato, nao no primeiro da faixa", () => {
    expect(initialPanelOf([item("a", "sleep")])).toBe("sleep");
  });
});

describe("tipo aberto", () => {
  const groups = artifactTypeGroupsOf([item("a", "sleep"), item("b", "text"), item("c", "food")]);

  test("o escolhido, ou o primeiro quando não escolheu ou o tipo saiu do que está à vista", () => {
    expect(openTypeOf(groups, "food")).toBe("food");
    expect(openTypeOf(groups, null)).toBe("text");
    expect(openTypeOf(groups, "router")).toBe("text");
    expect(openTypeOf([], "food")).toBeUndefined();
  });
});

describe("Salvos", () => {
  const marked = (id: string, type: string, bookmarkedAt?: string) => ({ id, type, ...(bookmarkedAt ? { bookmarkedAt } : {}) }) as ArtifactDto;
  const all = [marked("a", "text", "2026-12-10T10:00:00.000Z"), marked("b", "food"), marked("c", "text", "2026-12-12T10:00:00.000Z"), marked("d", "sleep", "2026-12-12T10:00:00.000Z")];

  test("so os salvos, do salvo mais recentemente para o mais antigo; o empate fica na ordem recebida", () => {
    expect(savedArtifactsOf(all).map((artifact) => artifact.id)).toEqual(["c", "d", "a"]);
    expect(savedArtifactsOf([])).toEqual([]);
  });

  test("o artefato salvo continua no grupo do tipo dele", () => {
    expect(artifactTypeGroupsOf(all).find((group) => group.type === "text")?.artifacts.map((artifact) => artifact.id)).toEqual(["a", "c"]);
  });

  test("abre em Salvos quando ha algo salvo, senao no primeiro tipo; e a escolha de Salvos vale mesmo vazia", () => {
    expect(initialPanelOf(all)).toBe(SAVED_KEY);
    expect(initialPanelOf([marked("b", "food"), marked("e", "text")])).toBe("text");
    expect(initialPanelOf([])).toBe(SAVED_KEY);
    const groups = artifactTypeGroupsOf([marked("b", "food")]);
    expect(openPanelOf(groups, SAVED_KEY)).toBe(SAVED_KEY);
    expect(openPanelOf(groups, null)).toBe("food");
    expect(openPanelOf(groups, "router")).toBe("food");
    expect(openPanelOf([], null)).toBe(SAVED_KEY);
  });
});
