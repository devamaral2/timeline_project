import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { AGENT_KIND_HUE, darkTheme, lightTheme, agentKindColors } from "@repo/theme";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "task-glyphs.module.css"), "utf8");

/** Os matizes declarados no CSS module: `[data-kind="request"] { --kind-hue: 187.8; }`. */
function cssHues(): Record<string, number> {
  const hues: Record<string, number> = {};
  for (const [, kind, hue] of css.matchAll(/\[data-kind="([\w]+)"\]\s*\{\s*--kind-hue:\s*([\d.]+)\s*;/g)) {
    hues[kind as string] = Number(hue);
  }
  return hues;
}

test("the web keeps the same hue per agent kind as @repo/theme", () => {
  expect(cssHues()).toEqual(AGENT_KIND_HUE);
});

test("every agent kind resolves to a different colour, in both themes", () => {
  for (const theme of [lightTheme, darkTheme]) {
    const colors = Object.keys(AGENT_KIND_HUE).map((kind) => agentKindColors(kind as keyof typeof AGENT_KIND_HUE, theme).color);
    expect(new Set(colors).size).toBe(colors.length);
  }
});

test("the capsules are the kind colour, softened", () => {
  const { color, backgroundColor, borderColor } = agentKindColors("request", lightTheme);
  const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
  expect(backgroundColor).toBe(`rgba(${red}, ${green}, ${blue}, 0.14)`);
  expect(borderColor).toBe(`rgba(${red}, ${green}, ${blue}, 0.24)`);
});
