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

// ---- fixtures proprias: cada teste abaixo tem a sua pasta de estado e o seu painel -----------------------

const extraRoots = [];
const extraViewers = [];
after(async () => {
  await Promise.all(extraViewers.map((started) => started.close().catch(() => {})));
  for (const folder of extraRoots) rmSync(folder, { recursive: true, force: true });
});

const SIMPLE = [{ id: "g", title: "Grupo", steps: [{ name: "um" }, { name: "dois" }] }];

function freshRoot() {
  const folder = mkdtempSync(join(tmpdir(), "braid-pagina-extra-"));
  extraRoots.push(folder);
  return folder;
}

function makeRun(folder, char, { start = "2026-12-03T10:00:00Z", message = `commit ${char}`, groups: runGroups = SIMPLE } = {}) {
  const sha = char.repeat(40);
  const runDir = join(folder, "logs", sha);
  mkdirSync(runDir, { recursive: true });
  let tick = Date.parse(start);
  const reporter = createRunState({ dir: runDir, sha, message, now: () => (tick += 1000), groups: runGroups });
  return { sha, dir: runDir, run: reporter };
}

async function panel(folder, options = {}) {
  const started = await startViewer({ stateDir: folder, idleMs: 0, pollMs: 25, isAlive: () => true, ...options });
  extraViewers.push(started);
  return started;
}

const outText = (page) => page.evaluate(() => document.querySelector("#out").textContent);

test("CRLF no fim da linha nao apaga a linha, e o retorno de carro no meio ainda mostra so o ultimo trecho", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "1");
  writeFileSync(join(dir, "um.log"), "foo\r\nbar\r\n10%\r50%\rpronto\r\n");
  run.stepStarted("um");
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("pronto"));
  assert.equal(await outText(page), "foo\nbar\npronto\n");
  await page.close();
});

test("cores de 256 e RGB sao consumidas sem virar codigos soltos; as 16 primeiras mapeiam para a classe", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "2");
  writeFileSync(
    join(dir, "um.log"),
    [
      "\x1b[38;5;1mvermelha256\x1b[0m",
      "\x1b[38;5;9mvermelha-clara\x1b[0m",
      "\x1b[38;5;200mrosa-sem-classe\x1b[0m",
      "\x1b[38;2;1;1;1mrgb\x1b[0m",
      "\x1b[48;5;1mfundo\x1b[0m",
      "\x1b[48;2;1;1;1mfundo-rgb\x1b[0m",
      "\x1b[1;32mnegrito-verde\x1b[0m",
      "",
    ].join("\n"),
  );
  run.stepStarted("um");
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("negrito-verde"));
  const classOf = (text) =>
    page.evaluate((needle) => {
      const spans = [...document.querySelectorAll("#out span span, #out > span > span")];
      const hit = spans.find((span) => span.textContent === needle);
      return hit ? hit.className : "";
    }, text);
  assert.equal(await classOf("vermelha256"), "c31");
  assert.equal(await classOf("vermelha-clara"), "c91");
  for (const plain of ["rosa-sem-classe", "rgb", "fundo", "fundo-rgb"]) {
    assert.equal(await classOf(plain), "", `${plain} nao ganha classe nem negrito`);
  }
  assert.equal(await classOf("negrito-verde"), "c32 b");
  await page.close();
});

test("etapa sem arquivo de log mostra o aviso certo para cada estado, e o aviso some quando o texto chega", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "3");
  writeFileSync(join(dir, "um.log"), "primeira\n");
  run.stepStarted("um");
  run.stepFinished("um", { ok: true });
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("primeira"));

  await page.click(".step:has-text('dois')");
  await page.waitForFunction(() => document.querySelector("#notice").textContent === "Esta etapa ainda não tem log.");

  // A etapa termina sem nunca ter gravado nada: o aviso passa a dizer que o log nao foi encontrado.
  run.stepStarted("dois");
  run.stepFinished("dois", { ok: false });
  await page.waitForFunction(() => document.querySelector("#notice").textContent === "Log não encontrado (apagado ou nunca gravado).");

  writeFileSync(join(dir, "dois.log"), "apareceu\n");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("apareceu"));
  assert.equal(await page.isHidden("#notice"), true);
  await page.close();
});

test("reconecta quando o painel cai e volta na mesma porta, sem duplicar o que ja estava na tela", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "4");
  writeFileSync(join(dir, "um.log"), "linha 1\n");
  run.stepStarted("um");
  const first = await panel(folder);
  const { port } = first;
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("linha 1"));
  await page.waitForFunction(() => document.querySelector("#conn").textContent === "ao vivo");

  await first.close();
  await page.waitForFunction(() => document.querySelector("#conn").textContent === "reconectando…");
  appendFileSync(join(dir, "um.log"), "linha 2\n");
  const second = await panel(folder, { port });
  assert.equal(second.port, port);

  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("linha 2"), null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector("#conn").textContent === "ao vivo");
  assert.equal(await outText(page), "linha 1\nlinha 2\n");
  await page.close();
});

test("o historico troca de execucao, mostra duracao e 'mais recente', e a escolha nao volta sozinha para a mais nova", { skip }, async () => {
  const folder = freshRoot();
  const older = makeRun(folder, "5", { start: "2026-12-03T09:00:00Z", message: "execucao antiga", groups: [{ id: "g", title: "Grupo antigo", steps: [{ name: "velha" }] }] });
  writeFileSync(join(older.dir, "velha.log"), "log da antiga\n");
  older.run.stepStarted("velha");
  older.run.stepFinished("velha", { ok: true });
  older.run.finish("passed", "Implantado: antiga.");
  const newer = makeRun(folder, "6", { start: "2026-12-03T10:00:00Z", message: "execucao nova", groups: [{ id: "g", title: "Grupo novo", steps: [{ name: "nova" }] }] });
  writeFileSync(join(newer.dir, "nova.log"), "log da nova\n");
  newer.run.stepStarted("nova");
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);

  // Segue a mais recente sozinho; o historico marca qual e e mostra a duracao da que terminou.
  await page.waitForFunction(() => document.querySelector("#summary .title")?.textContent === "execucao nova");
  await page.waitForSelector("#history .run");
  assert.equal(await page.locator("#history .latest").count(), 1);
  assert.match(await page.textContent("#history .run:has-text('execucao nova')"), /mais recente/);
  assert.doesNotMatch(await page.textContent("#history .run:has-text('execucao antiga')"), /mais recente/);
  assert.match(await page.textContent("#history .run:has-text('execucao antiga') .dur"), /^\d+s$/);
  // Rodando: a duracao e o tempo corrente (a fixture e de 2026-12-03, entao so o formato importa).
  assert.match(await page.textContent("#history .run:has-text('execucao nova') .dur"), /\d+s$/);

  await page.click("#history .run:has-text('execucao antiga')");
  await page.waitForFunction(() => document.querySelector("#summary .title")?.textContent === "execucao antiga");
  assert.equal(await page.textContent(".badge"), "passou");
  assert.deepEqual(await page.locator("#groups h2").allTextContents(), ["Grupo antigo"]);
  assert.equal(await page.textContent(".step.sel .name"), "velha");
  await page.waitForFunction(() => document.querySelector("#out").textContent === "log da antiga\n");

  // A pagina repete /api/runs a cada 3 s: depois de ao menos uma repeticao, continua na execucao escolhida.
  await page.waitForResponse((response) => response.url().endsWith("/api/runs"), { timeout: 10000 });
  await page.waitForResponse((response) => response.url().endsWith("/api/runs"), { timeout: 10000 });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  assert.equal(await page.textContent("#summary .title"), "execucao antiga");
  assert.match(page.url(), new RegExp(`run=${older.sha}`));
  await page.close();
});

test("a mesma execucao rodando de novo limpa o log e recomeca do inicio", { skip }, async () => {
  const folder = freshRoot();
  const { sha, dir, run } = makeRun(folder, "7", { start: "2026-12-03T10:00:00Z" });
  writeFileSync(join(dir, "um.log"), "do jeito antigo\n");
  run.stepStarted("um");
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("do jeito antigo"));

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const again = createRunState({ dir, sha, message: "commit 7", now: () => Date.parse("2026-12-03T12:00:00Z"), groups: SIMPLE });
  writeFileSync(join(dir, "um.log"), "recomecou\n");
  again.stepStarted("um");
  await page.waitForFunction(() => document.querySelector("#out").textContent === "recomecou\n", null, { timeout: 15000 });
  await page.close();
});

test("log muito longo: o aviso diz que o comeco saiu da tela e 'Copiar log' avisa que copia so o que esta nela", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "8");
  writeFileSync(join(dir, "um.log"), "inicio\n");
  run.stepStarted("um");
  const started = await panel(folder);
  const context = await browser.newContext();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: `http://127.0.0.1:${started.port}` });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("inicio"));
  assert.equal(await page.isHidden("#notice"), true);

  await page.evaluate(() => { follow = false; for (let index = 0; index < 4000; index++) appendLog(`linha ${index}\n`); });
  await page.waitForSelector("#notice:not([hidden])");
  assert.match(await page.textContent("#notice"), /começo do log saiu da tela.*um\.log/);
  assert.equal((await outText(page)).includes("inicio"), false);

  await page.click("#copy");
  await page.waitForFunction(() => document.querySelector("#copy").textContent === "Copiado só o que está na tela");
  await context.close();
});

test("as etapas e o histórico se escolhem pelo teclado, e o foco sobrevive às atualizações da lista", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "9");
  writeFileSync(join(dir, "um.log"), "log um\n");
  writeFileSync(join(dir, "dois.log"), "log dois\n");
  run.stepStarted("um");
  const started = await panel(folder);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForSelector("button.step");

  await page.focus("button.step[data-key=dois]");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("log dois"));
  assert.equal(await page.getAttribute("button.step[data-key=dois]", "class"), "step sel");

  // O painel refaz as listas a cada poucos segundos; o foco do teclado não pode voltar para o início da página.
  await page.focus("button.run");
  await page.evaluate(() => loadHistory());
  assert.equal(await page.evaluate(() => document.activeElement.className.startsWith("run")), true);
  await page.focus("button.step[data-key=dois]");
  await page.evaluate(() => render());
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), "dois");
  await page.close();
});

test("se a primeira consulta ao histórico falha, a página tenta de novo sozinha", { skip }, async () => {
  const folder = freshRoot();
  const { dir, run } = makeRun(folder, "a");
  writeFileSync(join(dir, "um.log"), "chegou\n");
  run.stepStarted("um");
  const started = await panel(folder);
  const page = await browser.newPage();
  let falhas = 2;
  await page.route("**/api/runs", (route) => (falhas-- > 0 ? route.abort() : route.continue()));
  await page.goto(`http://127.0.0.1:${started.port}/`);
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("chegou"), null, { timeout: 15000 });
  assert.equal(falhas < 0, true);
  await page.close();
});
