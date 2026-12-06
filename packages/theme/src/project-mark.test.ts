import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import {
  NAMED_PROJECT_GLYPH_IDS,
  PERSONAL_PROJECT_GLYPH_ID,
  PROJECT_COLOR_IDS,
  PROJECT_COLORS,
  PROJECT_GLYPH_CATEGORIES,
  PROJECT_GLYPH_IDS,
  PROJECT_GLYPHS,
  projectColorById,
  projectGlyphById,
  projectGlyphId,
  projectGlyphOf,
  projectHueOf,
} from "./project-mark";
import { hueForTag } from "./theme";

const ORIGINAL_16_IDS = [
  "knot", "tile", "diamond", "benzene", "grid", "branch", "power", "hourglass",
  "house", "wave", "sun", "currency", "target", "cluster", "spark", "flag",
] as const;

test("defines 144 unique project glyphs across 10 categories with unique SVG path data", () => {
  expect(PROJECT_GLYPH_CATEGORIES).toHaveLength(10);
  expect(PROJECT_GLYPHS).toHaveLength(144);
  expect(PROJECT_GLYPH_IDS).toHaveLength(144);

  const ids = new Set(PROJECT_GLYPHS.map((glyph) => glyph.id));
  expect(ids.size).toBe(144);
  for (const originalId of ORIGINAL_16_IDS) {
    expect(ids.has(originalId)).toBe(true);
  }

  const categoryIds = new Set(PROJECT_GLYPH_CATEGORIES.map((category) => category.id));
  expect(categoryIds.size).toBe(10);

  for (const glyph of PROJECT_GLYPHS) {
    expect(categoryIds.has(glyph.category)).toBe(true);
    expect(glyph.paths.length).toBeGreaterThan(0);
    expect(new Set(glyph.paths).size).toBe(glyph.paths.length);
    for (const path of glyph.paths) {
      expect(path.trim().length).toBeGreaterThan(0);
    }
  }

  expect(NAMED_PROJECT_GLYPH_IDS).toHaveLength(15);
  expect(NAMED_PROJECT_GLYPH_IDS).not.toContain(PERSONAL_PROJECT_GLYPH_ID);
});

test("keeps generated Android ProjectGlyphs.kt synchronized with packages/theme", () => {
  expect(() =>
    execFileSync("pnpm", ["exec", "tsx", "scripts/mobile/generate-project-glyphs.ts", "--check"], {
      cwd: process.cwd(),
      stdio: "pipe",
    }),
  ).not.toThrow();
});

test("defines 8 specific predefined project colors including neutral", () => {
  expect(PROJECT_COLORS).toHaveLength(8);
  expect(PROJECT_COLOR_IDS).toEqual(["teal", "blue", "violet", "rose", "coral", "amber", "green", "neutral"]);
  for (const color of PROJECT_COLORS) {
    expect(projectColorById(color.id)).toEqual(color);
  }
  expect(projectColorById("neutral")?.hue).toBeNull();
});

test("personal project defaults to neutral wave glyph, and named projects hash deterministically", () => {
  expect(PERSONAL_PROJECT_GLYPH_ID).toBe("wave");
  expect(projectGlyphId({ name: "diario", personal: true })).toBe("wave");
  expect(projectGlyphId({ name: "qualquer outro", personal: true })).toBe("wave");

  const names = [
    "timeline_project",
    "agent-skills",
    "t3code",
    "a",
    "7",
    "ágil",
    "órbita_ação",
    "meu projeto",
    "api.gateway",
    "acme/web",
    "timelineProject",
    "--lead--",
    "日本語",
    "😀proj",
    "",
  ];

  const seen = new Set<string>();
  for (const name of names) {
    const first = projectGlyphId({ name, personal: false });
    const second = projectGlyphId({ name, personal: false });
    expect(first).toBe(second);
    expect(first).not.toBe(PERSONAL_PROJECT_GLYPH_ID);
    expect(NAMED_PROJECT_GLYPH_IDS).toContain(first);
    seen.add(first);
  }
  expect(seen.size).toBeGreaterThan(5);
});

test("explicit glyph and color overrides take precedence over automatic rules and null falls back", () => {
  expect(projectGlyphId({ name: "diario", personal: true, glyph: "sun" })).toBe("sun");
  expect(projectGlyphId({ name: "diario", personal: true, glyph: null })).toBe("wave");
  expect(projectGlyphId({ name: "timeline_project", personal: false, glyph: "knot" })).toBe("knot");
  expect(projectGlyphOf({ name: "timeline_project", personal: false, glyph: "knot" })).toEqual(projectGlyphById("knot"));

  expect(projectHueOf({ name: "diario", personal: true })).toBeNull();
  expect(projectHueOf({ name: "diario", personal: true, color: "teal" })).toBe(185);
  expect(projectHueOf({ name: "diario", personal: true, color: null })).toBeNull();
  expect(projectHueOf({ name: "timeline_project", personal: false })).toBe(hueForTag("timeline_project"));
  expect(projectHueOf({ name: "timeline_project", personal: false, color: "amber" })).toBe(77);
  expect(projectHueOf({ name: "timeline_project", personal: false, color: "neutral" })).toBeNull();
  expect(projectHueOf({ name: "timeline_project", personal: false, color: null })).toBe(hueForTag("timeline_project"));
});
