import { expect, test } from "vitest";
import { type FacetDef, facetSelectionCount, facetViews, filterByFacets, passesFacets, toggleFacet } from "./facets";

interface Item {
  name: string;
  color: string;
  tags: string[];
}

const items: Item[] = [
  { name: "a", color: "red", tags: ["x", "y"] },
  { name: "b", color: "blue", tags: ["x"] },
  { name: "c", color: "blue", tags: [] },
  { name: "d", color: "green", tags: ["z"] },
];

const defs: FacetDef<Item>[] = [
  { id: "color", label: "Cor", valuesOf: (item) => [item.color], labelOf: (value) => value.toUpperCase(), order: ["green", "red"] },
  { id: "tag", label: "Tag", valuesOf: (item) => item.tags, labelOf: (value) => `#${value}` },
];

const names = (list: Item[]) => list.map((item) => item.name);

test("marcar e desmarcar um valor; a faceta que fica sem escolha sai da seleção", () => {
  const one = toggleFacet({}, "tag", "x");
  expect(one).toEqual({ tag: ["x"] });
  const two = toggleFacet(one, "tag", "y");
  expect(two).toEqual({ tag: ["x", "y"] });
  expect(toggleFacet(two, "tag", "x")).toEqual({ tag: ["y"] });
  expect(toggleFacet(one, "tag", "x")).toEqual({});
  expect(facetSelectionCount({ tag: ["x", "y"], color: ["red"] })).toBe(2);
  expect(facetSelectionCount({})).toBe(0);
});

test("dentro de uma faceta as escolhas somam; entre facetas, restringem", () => {
  expect(names(filterByFacets(items, defs, {}))).toEqual(["a", "b", "c", "d"]);
  expect(names(filterByFacets(items, defs, { color: ["red", "green"] }))).toEqual(["a", "d"]);
  expect(names(filterByFacets(items, defs, { color: ["blue"], tag: ["x"] }))).toEqual(["b"]);
  expect(names(filterByFacets(items, defs, { color: ["red"], tag: ["z"] }))).toEqual([]);
  // `skip` deixa uma faceta de fora: é como cada ficha mede o que ela mesma traria.
  expect(passesFacets(items[3], defs, { color: ["red"], tag: ["z"] }, "color")).toBe(true);
});

test("as fichas seguem a ordem fixa e, fora dela, vão da mais usada para a menos usada, com empate pelo nome", () => {
  const [color, tag] = facetViews(items, defs, {});
  expect(color.options.map((option) => option.label)).toEqual(["GREEN", "RED", "BLUE"]);
  expect(tag.options.map((option) => option.label)).toEqual(["#x", "#y", "#z"]);
  expect(tag.options.every((option) => !option.selected && !option.empty)).toBe(true);
});

test("a ficha que não traria nada com as outras escolhas fica apagada; a escolhida nunca", () => {
  const [color, tag] = facetViews(items, defs, { color: ["blue"] });
  expect(color.options.map((option) => [option.id, option.selected, option.empty])).toEqual([
    ["green", false, false],
    ["red", false, false],
    ["blue", true, false],
  ]);
  expect(tag.options.map((option) => [option.id, option.empty])).toEqual([["x", false], ["y", true], ["z", true]]);
});

test("o valor escolhido que saiu da lista continua como ficha, para poder ser desmarcado", () => {
  const onlyBlue = items.filter((item) => item.color === "blue");
  const [color, tag] = facetViews(onlyBlue, defs, { tag: ["z"] });
  expect(tag.options.map((option) => [option.id, option.selected])).toEqual([["x", false], ["z", true]]);
  expect(color.options.map((option) => [option.id, option.empty])).toEqual([["blue", true]]);
});

test("a faceta sem valor nenhum não é desenhada", () => {
  const untagged = items.filter((item) => item.tags.length === 0);
  expect(facetViews(untagged, defs, {}).map((view) => view.id)).toEqual(["color"]);
  expect(facetViews([], defs, {})).toEqual([]);
});

const hiding: FacetDef<Item>[] = [{ ...defs[0], hiddenByDefault: ["green"] }, defs[1]];
const options = (selection: Record<string, string[]>, id: string) =>
  facetViews(items, hiding, selection).find((facet) => facet.id === id)?.options.map((option) => [option.id, option.empty]);

test("o valor escondido por padrão fica de fora até a faceta dele ter escolha, e a ficha dele continua lá", () => {
  expect(names(filterByFacets(items, hiding, {}))).toEqual(["a", "b", "c"]);
  expect(names(filterByFacets(items, hiding, { color: ["green"] }))).toEqual(["d"]);
  expect(names(filterByFacets(items, hiding, { color: ["green", "red"] }))).toEqual(["a", "d"]);
  // Escolher outra faceta não traz o escondido.
  expect(names(filterByFacets(items, hiding, { tag: ["z"] }))).toEqual([]);
  expect(options({}, "color")).toEqual([["green", false], ["red", false], ["blue", false]]);
});

test("as outras facetas não ganham ficha pelo que está escondido, e ganham quando ele é escolhido", () => {
  expect(options({}, "tag")?.map(([id]) => id)).toEqual(["x", "y"]);
  expect(options({ color: ["green"] }, "tag")).toEqual([["x", true], ["y", true], ["z", false]]);
});

