import type { ArtifactDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { facetViews, filterByFacets } from "@/lib/filters/facets";
import { artifactFacetDefs } from "./artifact-facets";

/** Segunda-feira, 14 de setembro de 2026, 10h em São Paulo: a semana vai de domingo 13 a sábado 19. */
const NOW = new Date("2026-09-14T10:00:00-03:00");

function artifact(overrides: Partial<ArtifactDto> & { id: string }): ArtifactDto {
  return {
    name: "Nota",
    type: "text",
    schemaVersion: 1,
    data: { body: "" },
    global: false,
    derived: false,
    tasks: [],
    tags: [],
    revision: 1,
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    ...overrides,
  } as ArtifactDto;
}

const artifacts = [
  artifact({ id: "hoje", tags: ["casa"], updatedAt: "2026-09-14T09:00:00-03:00" }),
  artifact({ id: "domingo", type: "sleep", tags: ["saude", "casa"], updatedAt: "2026-09-13T00:30:00-03:00" }),
  artifact({ id: "mes", type: "skill", updatedAt: "2026-09-01T08:00:00-03:00", tasks: [{ taskId: "t1", relation: "uses", name: "Tarefa", actor: "human", kind: "common" }] }),
  artifact({ id: "antigo", type: "food", tags: ["saude"], updatedAt: "2026-08-31T23:30:00-03:00" }),
];

const defs = artifactFacetDefs(NOW);
const labels = (id: string) => facetViews(artifacts, defs, {}).find((facet) => facet.id === id)?.options.map((option) => option.label);
const ids = (selection: Record<string, string[]>) => filterByFacets(artifacts, defs, selection).map((item) => item.id);

test("as facetas dos artefatos, na ordem da gaveta", () => {
  expect(defs.map((def) => def.label)).toEqual(["Tipo", "Tag", "Atualizado", "Outros"]);
});

test("o tipo segue a ordem das gavetas da lista, com o nome no singular", () => {
  expect(labels("type")).toEqual(["Nota", "Refeição", "Sono", "Skill"]);
  expect(ids({ type: ["sleep", "food"] })).toEqual(["domingo", "antigo"]);
  expect(defs[0].labelOf("tipo_novo")).toBe("tipo_novo");
});

test("a tag vai da mais usada para a menos usada, com empate pelo nome", () => {
  expect(labels("tag")).toEqual(["#casa", "#saude"]);
  expect(ids({ tag: ["casa"] })).toEqual(["hoje", "domingo"]);
});

test("atualizado: hoje, a semana de domingo a sábado e o mês, um dentro do outro", () => {
  expect(labels("updated")).toEqual(["Hoje", "Esta semana", "Este mês"]);
  expect(ids({ updated: ["today"] })).toEqual(["hoje"]);
  expect(ids({ updated: ["week"] })).toEqual(["hoje", "domingo"]);
  // 31 de agosto às 23h30 é do mês passado.
  expect(ids({ updated: ["month"] })).toEqual(["hoje", "domingo", "mes"]);
});

test("outros: o que pertence a uma tarefa e o que está solto", () => {
  expect(labels("other")).toEqual(["Com tarefa", "Sem tarefa"]);
  expect(ids({ other: ["task"] })).toEqual(["mes"]);
  expect(ids({ other: ["loose"], type: ["text"] })).toEqual(["hoje"]);
});
