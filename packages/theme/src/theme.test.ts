import { expect, test } from "vitest";
import { AGENT_KIND_HUE } from "./tokens";
import { agentKindColors, agentKindHue, darkTheme, lightTheme, tagColors, themeFor } from "./theme";

test("resolves the palette to the hex the browser computes for the same oklch", () => {
  // Conferidos contra o valor que o Chrome computa para as mesmas cores no
  // globals.css: se a matriz de conversao regredir, estes quebram primeiro.
  expect(lightTheme.colors.background).toBe("#f1f5f6");
  expect(lightTheme.colors.border).toBe("#d9e3e6");
  expect(lightTheme.colors.primary).toBe("#203d46");
  expect(lightTheme.colors.brandAccent).toBe("#1e796b");
  expect(darkTheme.colors.background).toBe("#171720");
  expect(darkTheme.colors.card).toBe("#1d1e2a");
  expect(darkTheme.colors.brand).toBe("#00b5ab");
  expect(darkTheme.colors.brandSoft).toBe("#143b3d");
  expect(darkTheme.colors.training).toBe("#a5cb90");
  expect(darkTheme.colors.meal).toBe("#e2b57c");
  expect(lightTheme.colors.routine).toBe("#19759b");
  expect(lightTheme.colors.strandNevoa).toBe("#acc4cc");
});

test("falls back to the light theme for every scheme that is not dark", () => {
  // O React Native responde `"unspecified"` quando nao ha preferencia; o
  // browser responde `null`. Nenhum dos dois pode virar tema escuro.
  expect(themeFor("unspecified")).toBe(lightTheme);
  expect(themeFor(null)).toBe(lightTheme);
  expect(themeFor(undefined)).toBe(lightTheme);
  expect(themeFor("dark")).toBe(darkTheme);
});

test("gives the same tag the same color every time, and different tags different ones", () => {
  expect(tagColors("treino", lightTheme)).toEqual(tagColors("treino", lightTheme));
  expect(tagColors("treino", lightTheme).color).not.toBe(tagColors("estudo", lightTheme).color);
});

test("tags follow the lightness of the active theme", () => {
  expect(tagColors("treino", darkTheme).color).not.toBe(tagColors("treino", lightTheme).color);
});

test("every agent kind has its own hue, and the person kinds have none", () => {
  const hues = Object.keys(AGENT_KIND_HUE).map((kind) => agentKindHue(kind as keyof typeof AGENT_KIND_HUE));
  expect(new Set(hues).size).toBe(hues.length);
  for (const hue of hues) {
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
  }
});

test("the agent symbol follows the theme's lightness and chroma", () => {
  const light = agentKindColors("request", lightTheme);
  const dark = agentKindColors("request", darkTheme);
  expect(light.color).toMatch(/^#[0-9a-f]{6}$/);
  expect(light.color).not.toBe(dark.color);
  expect(lightTheme.kind).toEqual({ lightness: 0.53, chroma: 0.1 });
  expect(darkTheme.kind).toEqual({ lightness: 0.8, chroma: 0.095 });
});

test("the tag chip background is the tag color, softened", () => {
  const { color, backgroundColor } = tagColors("foco", lightTheme);
  const [red, green, blue] = [1, 3, 5].map((offset) =>
    Number.parseInt(color.slice(offset, offset + 2), 16),
  );
  expect(backgroundColor).toBe(`rgba(${red}, ${green}, ${blue}, 0.14)`);
});
