import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

/**
 * A gramática do detalhe do artefato (spec #189): Sans + Mono, sem serifa nem itálico, fios `--hairline`, e a
 * trilha dos momentos de pico na cor da marca. Como o jsdom não calcula estilo, a guarda lê os módulos CSS das
 * variantes, como `css-module-colors.test.ts` faz com as cores. O corpo do sono é de outro ticket e fica de fora.
 */
const notes = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(notes, file), "utf8");

const variants = [
  "summary-cards.module.css", // Notícias, Resumo de e-mail, Transcrição
  "markdown.module.css", // Nota e Resumo de WhatsApp
  "note-body.module.css", // Alimento e Treino
  "meal-recipe.module.css", // receita do Alimento
  "notes.module.css", // arquivos de Skill, Agente e Roteador
  "agent-file-backups.module.css", // backups do arquivo do Hermes
  "artifact-detail.module.css", // cabeçalho
];

test.each(variants)("%s não usa serifa nem itálico", (file) => {
  const css = read(file);
  expect(css).not.toMatch(/--font-display/);
  expect(css).not.toMatch(/serif/);
  expect(css).not.toMatch(/font-style:\s*italic/);
});

test("a trilha dos momentos de pico da transcrição usa a cor da marca", () => {
  const rule = read("summary-cards.module.css").match(/\.track i\s*\{[^}]*\}/)?.[0] ?? "";
  expect(rule).toContain("var(--brand)");
});

test.each([
  ["summary-cards.module.css", /\.card\s*\{[^}]*border:\s*1px solid var\(--hairline\)/],
  ["summary-cards.module.css", /\.score\s*\{[^}]*border:\s*1px solid var\(--hairline\)/],
  ["note-body.module.css", /\.foods li\s*\{[^}]*border-bottom:\s*1px solid var\(--hairline\)/],
  ["agent-file-backups.module.css", /\.row\s*\{[^}]*border-bottom:\s*1px solid var\(--hairline\)/],
])("%s separa com fio --hairline (%s)", (file, rule) => {
  expect(read(file)).toMatch(rule);
});

test("os números de refeição e treino são tabulares", () => {
  const css = read("note-body.module.css");
  for (const selector of [".bigNumberValue", ".macroValue", ".kcalValue", ".metricValue"]) {
    const rule = css.split("\n").filter((line) => line.startsWith(`${selector} {`)).join(" ");
    expect(rule, selector).toContain("font-variant-numeric: tabular-nums");
  }
});
