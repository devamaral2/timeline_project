// A pagina do painel num navegador de verdade, sobre o mesmo painel com pastas de fixtures.
// Pula sozinho quando o Chromium do Playwright nao esta instalado (pnpm exec playwright install chromium).

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createRunState } from "./run-state.mjs";
import { startViewer } from "./viewer.mjs";

let chromium = null;
try {
  ({ chromium } = await import("@playwright/test"));
} catch {}

let browser = null;
if (chromium) {
  try {
    browser = await chromium.launch();
  } catch {}
}

const skip = browser ? false : "Chromium do Playwright indisponivel";
const SHA = "d".repeat(40);
const groups = [
  { id: "g1", title: "Verificacoes", steps: [{ name: "biome" }, { name: "typecheck" }] },
  { id: "g2", title: "Testes", steps: [{ name: "unit" }, { name: "build" }] },
];

let root;
let viewer;
let dir;
let run;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "braid-pagina-"));
  dir = join(root, "logs", SHA);
  mkdirSync(dir, { recursive: true });
  run = createRunState({ dir, sha: SHA, message: "commit da pagina", groups });
  writeFileSync(join(dir, "biome.log"), "\x1b[32mbiome ok\x1b[0m\n");
  run.stepStarted("biome");
  run.stepFinished("biome", { ok: true });
  writeFileSync(join(dir, "typecheck.log"), "tipos ok\n");
  run.stepStarted("typecheck");
  run.stepFinished("typecheck", { ok: true });
  writeFileSync(join(dir, "unit.log"), "teste 1\n\x1b[31mFALHA no teste 2\x1b[0m\n");
  run.stepStarted("unit");
  run.stepStarted("build");
  writeFileSync(join(dir, "build.log"), "compilando\n");
  if (browser) viewer = await startViewer({ stateDir: root, idleMs: 0, pollMs: 25, isAlive: () => true });
});

after(async () => {
  await browser?.close();
  await viewer?.close();
  rmSync(root, { recursive: true, force: true });
});

test("a pagina mostra a etapa em andamento, recebe o log ao vivo e passa a etapa que falhou para o primeiro plano", { skip }, async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${viewer.port}/`);

  // Sem escolha do usuario, acompanha a etapa que esta rodando (a primeira delas), com as cores ANSI interpretadas.
  await page.waitForSelector(".step.sel");
  assert.equal(await page.textContent(".badge"), "rodando");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("teste 1"));
  assert.match(await page.textContent(".step.sel .name"), /unit|build/);
  assert.equal(await page.locator("#out span.c31").count(), 1);

  // Linhas novas chegam sem recarregar.
  appendFileSync(join(dir, "unit.log"), "teste 3\n");
  appendFileSync(join(dir, "build.log"), "mais uma\n");
  await page.waitForFunction(() => /teste 3|mais uma/.test(document.querySelector("#out").textContent));

  // Escolher outra etapa mostra o log dela e pausa o modo automatico.
  await page.click(".step:has-text('biome')");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("biome ok"));
  assert.equal(await page.isVisible("#auto"), true);

  // A falha de uma etapa vira o foco assim que o modo automatico volta.
  run.stepFinished("unit", { ok: false });
  run.stepFinished("build", { ok: false, aborted: true });
  run.finish("failed", "quebrou no unit");
  await page.click("#auto");
  await page.waitForFunction(() => document.querySelector(".step.sel .name")?.textContent === "unit");
  assert.equal(await page.textContent(".badge"), "falhou");
  assert.match(await page.textContent("#conclusion"), /quebrou no unit/);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("FALHA no teste 2"));
  assert.equal(await page.isVisible("#auto"), false);
  await page.close();
});

test("rolar para cima pausa o acompanhamento do final e o botao volta para ele", { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  await page.goto(`http://127.0.0.1:${viewer.port}/?run=${SHA}`);
  await page.click(".step:has-text('build')");
  const lines = Array.from({ length: 300 }, (_, index) => `linha ${index}\n`).join("");
  appendFileSync(join(dir, "build.log"), lines);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("linha 299"));

  // Acompanhando: o final fica visivel.
  assert.equal(await page.evaluate(() => { const box = document.querySelector("#scroll"); return box.scrollTop + box.clientHeight >= box.scrollHeight - 8; }), true);
  await page.evaluate(() => { document.querySelector("#scroll").scrollTop = 0; });
  await page.waitForSelector("#tail:not([hidden])");

  // Com o acompanhamento pausado, o que chega nao puxa a rolagem de volta.
  appendFileSync(join(dir, "build.log"), "linha nova\n");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("linha nova"));
  assert.equal(await page.evaluate(() => document.querySelector("#scroll").scrollTop), 0);

  await page.click("#tail");
  assert.equal(await page.isHidden("#tail"), true);
  await page.close();
});
