import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ViewColor } from "@repo/contracts";
import { partColorsOf } from "@repo/generative-ui/view";
import { blackTokens, darkTokens, lightTokens } from "@repo/theme";
import { expect, test } from "vitest";

const hueOf = (oklch: string) => Number(/oklch\(\S+ \S+ ([\d.]+)\)/.exec(oklch)?.[1]);
/** O rosa das gorduras e o unico fixo que nao esta nos tokens: o matiz sai do `--macro-fat` do globals.css. */
const MACRO_FAT_HUE = hueOf(/--macro-fat:\s*([^;]+);/.exec(readFileSync(join(__dirname, "../../styles/globals.css"), "utf8"))?.[1] ?? "");
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

test("o rosa das gorduras tem matiz no globals.css", () => {
  expect(Number.isFinite(MACRO_FAT_HUE)).toBe(true);
});

test("nenhuma parte se confunde com a do tipo, com qualquer matiz e em qualquer tema", () => {
  for (const { colors } of [lightTokens, darkTokens, blackTokens]) {
    const fixed: Partial<Record<ViewColor, number>> = {
      routine: hueOf(colors.routine), brand: hueOf(colors.brand), warning: hueOf(colors.warning), sleep: hueOf(colors.sleep), "macro-fat": MACRO_FAT_HUE,
    };
    for (let hue = 0; hue < 360; hue += 1) {
      const parts = partColorsOf(hue);
      expect(new Set(parts).size).toBe(5);
      // "ink" nao tem matiz (e a cor do texto): so as cromaticas podem chegar perto da do tipo.
      const near = parts.filter((color) => { const other = fixed[color]; return other !== undefined && apart(hue, other) < 25; });
      expect({ hue, near }).toEqual({ hue, near: [] });
    }
  }
});
