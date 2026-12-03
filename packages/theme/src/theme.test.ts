import { expect, test } from "vitest";
import { blackTheme, darkTheme, lightTheme, tagColors, themeFor } from "./theme";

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
  expect(lightTheme.colors.hairline).toBe("#b9c7cb");
  expect(darkTheme.colors.hairline).toBe("#2b2d3c");
});

test("the black theme is a dark scheme over a pure black background", () => {
  expect(blackTheme.scheme).toBe("dark");
  expect(blackTheme.colors.background).toBe("#000000");
  expect(blackTheme.colors.foreground).toBe("#f3f3f6");
  expect(blackTheme.colors.card).toBe("#0b0b0e");
  expect(blackTheme.colors.brand).toBe("#2dc4b6");
  expect(blackTheme.colors.warning).toBe("#ebb868");
  expect(blackTheme.colors.routine).toBe("#78b7f5");
  expect(blackTheme.colors.hairline).toBe("#1b1b21");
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

test("the tag chip background is the tag color, softened", () => {
  const { color, backgroundColor } = tagColors("foco", lightTheme);
  const [red, green, blue] = [1, 3, 5].map((offset) =>
    Number.parseInt(color.slice(offset, offset + 2), 16),
  );
  expect(backgroundColor).toBe(`rgba(${red}, ${green}, ${blue}, 0.14)`);
});
