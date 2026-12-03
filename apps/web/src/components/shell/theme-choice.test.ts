import { afterEach, expect, test } from "vitest";
import { applyTheme, themeOf, THEME_STORAGE_KEY } from "./theme-choice";

afterEach(() => {
  document.documentElement.className = "";
  window.localStorage.clear();
});

test("Preto is a dark theme with the black palette on top", () => {
  const root = document.documentElement;
  applyTheme(root, "black");

  expect(root.classList.contains("dark")).toBe(true);
  expect(root.classList.contains("black")).toBe(true);
  expect(themeOf(root)).toBe("black");
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("black");
});

test("going from Preto to Escuro keeps dark and drops the black palette", () => {
  const root = document.documentElement;
  applyTheme(root, "black");
  applyTheme(root, "dark");

  expect(root.classList.contains("dark")).toBe(true);
  expect(root.classList.contains("black")).toBe(false);
  expect(themeOf(root)).toBe("dark");
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
});

test("Claro clears both classes", () => {
  const root = document.documentElement;
  applyTheme(root, "black");
  applyTheme(root, "light");

  expect(root.className).toBe("");
  expect(themeOf(root)).toBe("light");
});
