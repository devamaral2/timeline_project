import { describe, expect, it } from "vitest";
import { isCatalog } from "./mark-catalog";

const valid = {
  version: "sha256-x",
  grid: 16,
  strokeWidth: 1.4,
  categories: [{ id: "shapes", label: "Formas" }],
  glyphs: [{ id: "knot", label: "Nó", category: "shapes", paths: ["M0 0h1"] }],
  colors: [{ id: "neutral", label: "Neutro", hue: null }],
};

describe("isCatalog", () => {
  it("accepts a well formed catalog", () => {
    expect(isCatalog(valid)).toBe(true);
  });

  it.each([
    ["a null color", { ...valid, colors: [null] }],
    ["a color without a hue", { ...valid, colors: [{ id: "blue", label: "Azul" }] }],
    ["a null category", { ...valid, categories: [null] }],
    ["a category without a label", { ...valid, categories: [{ id: "shapes" }] }],
    ["a null glyph", { ...valid, glyphs: [null] }],
    ["a glyph without a label", { ...valid, glyphs: [{ id: "knot", category: "shapes", paths: [] }] }],
    ["a glyph path that is not text", { ...valid, glyphs: [{ ...valid.glyphs[0], paths: [1] }] }],
  ])("rejects %s", (_case, value) => {
    expect(isCatalog(value)).toBe(false);
  });
});
