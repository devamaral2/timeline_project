// O painel do pipeline visto de fora: o contrato HTTP sobre uma pasta de estado (logs/<sha>/run.json + .log).
// Os testes sobem o painel numa porta temporaria; o lado que escreve o estado (run-state + runStep) e conferido
// lendo pelo mesmo contrato, nao por dentro.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runGroup, runStep } from "./run.mjs";
import { createRunState } from "./run-state.mjs";
import { startViewer } from "./viewer.mjs";
import { openBrowser, probe, startPanel } from "./viewer-launch.mjs";

const sha = (char) => char.repeat(40);
const A = sha("a");
const B = sha("b");
const GROUPS = [
  { id: "g1", title: "Verificacoes", steps: [{ name: "biome" }, { name: "typecheck" }] },
  { id: "g2", title: "Publicacao e deploy", steps: [{ name: "deploy" }, { name: "apk-drive", soft: true }] },
];

let root;
let stateDir;
const viewers = [];

before(() => {
  root = mkdtempSync(join(tmpdir(), "braid-painel-"));
});
after(async () => {
  await Promise.all(viewers.map((viewer) => viewer.close()));
  rmSync(root, { recursive: true, force: true });
});

function freshState() {
  stateDir = mkdtempSync(join(root, "estado-"));
  return stateDir;
}

function makeRun(char, { start, pid = process.pid, finish, steps = {} } = {}) {
  const dir = join(stateDir, "logs", sha(char));
  mkdirSync(dir, { recursive: true });
  let tick = Date.parse(start ?? "2026-12-03T10:00:00Z");
  const run = createRunState({ dir, sha: sha(char), message: `commit ${char}`, pid, now: () => (tick += 1000), groups: GROUPS });
  for (const [name, spec] of Object.entries(steps)) {
    run.stepStarted(name);
    if (spec.log !== undefined) writeFileSync(join(dir, `${name}.log`), spec.log);
    if (spec.finish) run.stepFinished(name, spec.finish);
  }
  if (finish) run.finish(...finish);
  return { run, dir };
}

async function viewer(options = {}) {
  const started = await startViewer({ stateDir, idleMs: 0, pollMs: 15, ...options });
  viewers.push(started);
  return started;
}

const json = async (port, path) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) };
};

// Um cliente SSE: junta as mensagens recebidas ({ id, tipo, data }) e deixa esperar por uma delas.
function sse(port, path, headers = {}) {
  const mensagens = [];
  let buffer = "";
  let pedido;
  const waiters = [];
  const ready = new Promise((resolve) => {
    pedido = get({ host: "127.0.0.1", port, path, headers }, (response) => {
      resolve(response);
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        buffer += chunk;
        for (let index = buffer.indexOf("\n\n"); index >= 0; index = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const mensagem = { id: null, tipo: null, data: null };
          for (const line of block.split("\n")) {
            if (line.startsWith("id: ")) mensagem.id = line.slice(4);
            else if (line.startsWith("data: ")) {
              const corpo = JSON.parse(line.slice(6));
              mensagem.tipo = corpo.tipo;
              mensagem.data = corpo.dados;
            }
          }
          if (mensagem.tipo !== null) mensagens.push(mensagem);
          for (const waiter of waiters.splice(0)) waiter();
        }
      });
    });
    pedido.on("error", () => {});
  });
  return {
    mensagens,
    ready,
    close: () => pedido.destroy(),
    async waitFor(predicate, ms = 3000) {
      const deadline = Date.now() + ms;
      while (!mensagens.some(predicate)) {
        if (Date.now() > deadline) throw new Error(`mensagem nao chegou: ${JSON.stringify(mensagens).slice(0, 600)}`);
        await new Promise((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 25);
        });
      }
      return mensagens.find(predicate);
    },
  };
}

test("lista as execucoes da mais nova para a mais antiga e serve a mais recente por 'latest'", async () => {
  freshState();
  makeRun("a", { start: "2026-12-03T10:00:00Z", finish: ["passed", "Implantado: aaaaaaaaa."] });
  makeRun("b", { start: "2026-12-03T11:00:00Z", finish: ["failed", "Os testes falharam."] });
  const { port } = await viewer();

  const runs = await json(port, "/api/runs");
  assert.deepEqual(runs.body.map((run) => [run.sha, run.status, run.message]), [
    [B, "failed", "commit b"],
    [A, "passed", "commit a"],
  ]);
  const latest = await json(port, "/api/runs/latest");
  assert.equal(latest.body.sha, B);
  assert.equal(latest.body.conclusion, "Os testes falharam.");
  assert.deepEqual(latest.body.groups.map((group) => group.title), ["Verificacoes", "Publicacao e deploy"]);
  assert.equal((await json(port, `/api/runs/${A}`)).body.conclusion, "Implantado: aaaaaaaaa.");
});

test("sem nenhuma execucao: lista vazia e 404 em 'latest'", async () => {
  freshState();
  const { port } = await viewer();
  assert.deepEqual((await json(port, "/api/runs")).body, []);
  assert.equal((await json(port, "/api/runs/latest")).status, 404);
});

test("execucao 'rodando' cujo processo morreu aparece como interrompida; com o processo vivo, segue rodando", async () => {
  freshState();
  makeRun("a", { steps: { biome: { log: "x\n" } } }); // biome rodando, o resto aguardando
  const dead = await viewer({ isAlive: () => false });
  const interrupted = (await json(dead.port, `/api/runs/${A}`)).body;
  assert.equal(interrupted.status, "interrupted");
  const steps = Object.fromEntries(interrupted.groups.flatMap((group) => group.steps).map((step) => [step.name, step.status]));
  assert.deepEqual(steps, { biome: "stopped", typecheck: "skipped", deploy: "skipped", "apk-drive": "skipped" });

  const alive = await viewer({ isAlive: () => true });
  assert.equal((await json(alive.port, `/api/runs/${A}`)).body.status, "running");
});

test("a janela do log respeita o offset e os nomes invalidos nao saem da pasta", async () => {
  freshState();
  makeRun("a", { steps: { biome: { log: "linha 1\nlinha 2\n", finish: { ok: true } } } });
  const { port } = await viewer();

  const all = (await json(port, `/api/runs/${A}/logs/biome`)).body;
  assert.equal(all.text, "linha 1\nlinha 2\n");
  assert.equal(all.next, all.size);
  const rest = (await json(port, `/api/runs/${A}/logs/biome?offset=8`)).body;
  assert.equal(rest.text, "linha 2\n");
  assert.equal((await json(port, `/api/runs/${A}/logs/typecheck`)).status, 404);
  assert.equal((await json(port, `/api/runs/${A}/logs/..%2F..%2Fx`)).status, 404);
  assert.equal((await json(port, "/api/runs/nao-e-sha")).status, 404);
});

test("SSE: o estado vem primeiro, depois o log existente, depois as linhas acrescentadas em ordem", async () => {
  freshState();
  const { dir } = makeRun("a", { steps: { biome: { log: "um\ndois\n" } } });
  const { port } = await viewer({ isAlive: () => true });
  const client = sse(port, `/api/runs/${A}/stream?step=biome&from=0`);
  await client.ready;

  const first = await client.waitFor((m) => m.tipo === "log");
  assert.equal(client.mensagens[0].tipo, "state");
  assert.equal(first.data.text, "um\ndois\n");
  assert.equal(first.data.offset, 0);

  appendFileSync(join(dir, "biome.log"), "tres\n");
  const second = await client.waitFor((m) => m.tipo === "log" && m.data.text === "tres\n");
  assert.equal(second.data.offset, first.data.next);
  assert.equal(second.id, String(second.data.next));
  client.close();
});

test("SSE: uma linha incompleta espera o resto, e a etapa terminada entrega o que sobrou", async () => {
  freshState();
  const { dir, run } = makeRun("a", { steps: { biome: { log: "pronta\nmeia" } } });
  const { port } = await viewer({ isAlive: () => true });
  const client = sse(port, `/api/runs/${A}/stream?step=biome&from=0`);
  await client.ready;

  const first = await client.waitFor((m) => m.tipo === "log");
  assert.equal(first.data.text, "pronta\n");
  appendFileSync(join(dir, "biome.log"), " linha\n");
  await client.waitFor((m) => m.tipo === "log" && m.data.text === "meia linha\n");

  appendFileSync(join(dir, "biome.log"), "sem quebra");
  run.stepFinished("biome", { ok: true });
  await client.waitFor((m) => m.tipo === "log" && m.data.text === "sem quebra");
  await client.waitFor((m) => m.tipo === "state" && m.data.groups[0].steps[0].status === "passed");
  client.close();
});

test("SSE: reconectar com o ultimo identificador continua sem perder nem repetir linhas", async () => {
  freshState();
  const { dir } = makeRun("a", { steps: { biome: { log: "a\nb\n" } } });
  const { port } = await viewer({ isAlive: () => true });
  const one = sse(port, `/api/runs/${A}/stream?step=biome&from=0`);
  await one.ready;
  const seen = await one.waitFor((m) => m.tipo === "log");
  one.close();

  appendFileSync(join(dir, "biome.log"), "c\n");
  const two = sse(port, `/api/runs/${A}/stream?step=biome`, { "last-event-id": seen.id });
  await two.ready;
  const resumed = await two.waitFor((m) => m.tipo === "log");
  assert.equal(resumed.data.text, "c\n");
  two.close();
});

test("SSE: a mesma execucao rodando de novo (outro startedAt) zera o cursor e manda 'reset', mesmo que o log novo seja maior", async () => {
  freshState();
  const { dir } = makeRun("a", { start: "2026-12-03T10:00:00Z", steps: { biome: { log: "um\ndois\n" } } });
  const { port } = await viewer({ isAlive: () => true });
  const client = sse(port, `/api/runs/${A}/stream?step=biome&from=0`);
  await client.ready;
  await client.waitFor((m) => m.tipo === "log" && m.data.text === "um\ndois\n");

  // Como o pipeline faz: apaga a pasta, recria o run.json e so depois grava o log (maior que o cursor antigo).
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const again = createRunState({ dir, sha: A, message: "de novo", now: () => Date.parse("2026-12-03T12:00:00Z"), groups: GROUPS });
  await client.waitFor((m) => m.tipo === "reset");
  writeFileSync(join(dir, "biome.log"), "novinho em folha\nsegunda\n");
  again.stepStarted("biome");
  const fresh = await client.waitFor((m) => m.tipo === "log" && m.data.text === "novinho em folha\nsegunda\n");
  assert.equal(fresh.data.offset, 0);
  client.close();
});

test("SSE: etapa sem arquivo de log recebe UMA mensagem 'semlog', e o log que aparece depois chega normalmente", async () => {
  freshState();
  const { dir } = makeRun("a", { steps: {} });
  const { port } = await viewer({ isAlive: () => true });
  const client = sse(port, `/api/runs/${A}/stream?step=biome&from=0`);
  await client.ready;
  const missing = await client.waitFor((m) => m.tipo === "semlog");
  assert.equal(missing.data.step, "biome");
  await new Promise((resolve) => setTimeout(resolve, 150)); // varias leituras do painel sem o arquivo
  writeFileSync(join(dir, "biome.log"), "agora tem\n");
  await client.waitFor((m) => m.tipo === "log" && m.data.text === "agora tem\n");
  assert.equal(client.mensagens.filter((m) => m.tipo === "semlog").length, 1);
  client.close();
});

test("SSE: sem 'from' o log grande comeca pelo final, alinhado ao inicio de uma linha", async () => {
  freshState();
  const lines = Array.from({ length: 60000 }, (_, index) => `linha ${index}\n`).join("");
  makeRun("a", { steps: { biome: { log: lines, finish: { ok: true } } } });
  const { port } = await viewer();
  const client = sse(port, `/api/runs/${A}/stream?step=biome`);
  await client.ready;
  const first = await client.waitFor((m) => m.tipo === "log");
  assert.ok(first.data.offset > 0, "pulou o comeco");
  assert.match(first.data.text, /^linha \d+\n/, "comeca numa linha inteira");
  assert.ok(first.data.size - first.data.offset <= 300 * 1024, "so a janela do final, nao o arquivo inteiro");
  await client.waitFor((m) => m.tipo === "log" && m.data.text.endsWith("linha 59999\n"));
  client.close();
});

test("so responde no endereco local e so le: host estranho e metodos que escrevem sao recusados", async () => {
  freshState();
  makeRun("a");
  const { port } = await viewer();
  const call = (options) =>
    new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/runs", ...options }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      });
      req.end();
    });
  assert.equal(await call({ headers: { host: "evil.example.com" } }), 403);
  assert.equal(await call({ headers: { host: `localhost:${port}` } }), 200);
  assert.equal(await call({ method: "POST" }), 405);
  assert.equal(await call({ method: "DELETE" }), 405);
});

test("a pagina e servida na raiz", async () => {
  freshState();
  const { port } = await viewer();
  const response = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>Pipeline<\/title>/);
});

test("/api/health: 'viewing' vale por um tempo depois que uma pagina pede /api/runs, e o proprio /api/health nao o renova", async () => {
  freshState();
  const { port } = await viewer({ viewingMs: 300 });
  assert.equal((await json(port, "/api/health")).body.viewing, false);

  await json(port, "/api/runs");
  assert.equal((await json(port, "/api/health")).body.viewing, true);

  // Consultar a saude sem parar nao pode manter o carimbo vivo: ele expira.
  const deadline = Date.now() + 5000;
  let viewing = true;
  while (viewing && Date.now() < deadline) {
    viewing = (await json(port, "/api/health")).body.viewing;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  assert.equal(viewing, false, "o /api/health renovou o carimbo");
});

test("encerra por ociosidade, mas nao com cliente conectado nem com execucao rodando", async () => {
  freshState();
  const idle = new Promise((resolve) => {
    startViewer({ stateDir, idleMs: 120, idleTickMs: 20, onIdle: () => resolve("ocioso") }).then((started) => viewers.push(started));
  });
  assert.equal(await idle, "ocioso");

  // Execucao rodando: nunca fica ocioso.
  freshState();
  makeRun("a");
  let fired = false;
  const busy = await startViewer({ stateDir, idleMs: 100, idleTickMs: 20, isAlive: () => true, onIdle: () => (fired = true) });
  viewers.push(busy);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(fired, false);

  // Cliente conectado: tambem nao.
  freshState();
  let firedClient = false;
  const watched = await startViewer({ stateDir, idleMs: 100, idleTickMs: 20, onIdle: () => (firedClient = true) });
  viewers.push(watched);
  makeRun("b", { finish: ["passed", "ok"] });
  const client = sse(watched.port, `/api/runs/${B}/stream`);
  await client.ready;
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(firedClient, false);
  client.close();
});

// ---- o lado que escreve o estado, visto pelo mesmo contrato ------------------------------------------

test("o executor de etapas grava passou, falhou e parada, e o painel mostra o que o pipeline fez", async () => {
  freshState();
  const dir = join(stateDir, "logs", A);
  mkdirSync(dir, { recursive: true });
  const reporter = createRunState({
    dir,
    sha: A,
    message: "teste do executor",
    groups: [
      { id: "g", title: "Grupo", steps: [{ name: "ok" }, { name: "quebra" }, { name: "longa" }] },
      { id: "p", title: "Publicacao", steps: [{ name: "aviso", soft: true }] },
    ],
  });
  const node = (code) => ({ command: process.execPath, args: ["-e", code] });
  const context = { cwd: root, env: process.env, logDir: dir, reporter };

  const results = await runGroup(
    [
      { name: "ok", ...node("console.log('feito')") },
      { name: "quebra", ...node("console.error('ruim'); setTimeout(() => process.exit(3), 1000)") },
      { name: "longa", ...node("setTimeout(()=>{}, 60000)") },
    ],
    context,
  );
  assert.deepEqual(results.map((result) => [result.name, result.ok]), [["ok", true], ["quebra", false], ["longa", false]]);
  await runStep({ name: "aviso", ...node("process.exit(1)") }, context);
  reporter.finish("failed", "quebrou");

  const { port } = await viewer();
  const run = (await json(port, `/api/runs/${A}`)).body;
  const status = Object.fromEntries(run.groups.flatMap((group) => group.steps).map((step) => [step.name, step.status]));
  assert.deepEqual(status, { ok: "passed", quebra: "failed", longa: "stopped", aviso: "warning" });
  assert.equal(run.status, "failed");
  assert.equal(run.conclusion, "quebrou");
  assert.equal((await json(port, `/api/runs/${A}/logs/ok`)).body.text, "feito\n");
  assert.equal((await json(port, `/api/runs/${A}/logs/quebra`)).body.text, "ruim\n");
});

// ---- como o pipeline sobe e abre o painel ----------------------------------------------------------

test("startPanel reaproveita o painel que ja responde e abre o navegador so quando ninguem o olha", async () => {
  freshState();
  makeRun("a");
  const { port } = await viewer({ isAlive: () => true });
  const opened = [];
  const logs = [];
  const env = { BRAID_PIPELINE_UI_PORT: String(port) };

  const url = await startPanel({ stateDir, env, log: (line) => logs.push(line), open: (target) => opened.push(target) });
  assert.equal(url, `http://127.0.0.1:${port}/`);
  assert.deepEqual(opened, [url]);
  assert.match(logs[0], /Painel do pipeline: http/);

  // Com alguem olhando, nao abre outra aba.
  const client = sse(port, `/api/runs/${A}/stream`);
  await client.ready;
  await startPanel({ stateDir, env, log: () => {}, open: (target) => opened.push(target) });
  assert.equal(opened.length, 1);
  client.close();

  // Uma pagina aberta (mesmo sem execucao a seguir, sem stream) tambem conta: ela repete /api/runs.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const quiet = await viewer({ isAlive: () => true });
  await json(quiet.port, "/api/runs");
  await startPanel({ stateDir, env: { BRAID_PIPELINE_UI_PORT: String(quiet.port) }, log: () => {}, open: (target) => opened.push(target) });
  assert.equal(opened.length, 1);

  // BRAID_PIPELINE_OPEN=0 desliga.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await startPanel({ stateDir, env: { ...env, BRAID_PIPELINE_OPEN: "0" }, log: () => {}, open: (target) => opened.push(target) });
  assert.equal(opened.length, 1);
});

test("startPanel nunca lanca: se o painel nao sobe, o pipeline so recebe um aviso", async () => {
  freshState();
  // Uma porta ocupada por outro programa (que nao e o painel): o painel nao pode subir ali.
  const squatter = createServer((_, response) => response.end("outra coisa"));
  await new Promise((resolve) => squatter.listen(0, "127.0.0.1", resolve));
  const { port } = squatter.address();
  const logs = [];
  const url = await startPanel({ stateDir, env: { BRAID_PIPELINE_UI_PORT: String(port) }, log: (line) => logs.push(line), open: () => assert.fail("nao devia abrir") });
  squatter.close();
  assert.equal(url, null);
  assert.match(logs.join("\n"), /nao subiu/);
  assert.equal(await probe(port), null);
});

test("um Last-Event-ID invalido nao derruba o painel: a conexao volta ao ponto normal de partida", async () => {
  freshState();
  makeRun("a", { steps: { biome: { log: "primeira\nsegunda\n", finish: { ok: true } } } });
  const { port } = await viewer();
  for (const invalido of ["-2", "-1", "abc", "99999999999999999999"]) {
    const cliente = sse(port, `/api/runs/${A}/stream?step=biome&from=0`, { "last-event-id": invalido });
    await cliente.ready;
    const log = await cliente.waitFor((mensagem) => mensagem.tipo === "log");
    assert.equal(log.data.text, "primeira\nsegunda\n", invalido);
    cliente.close();
  }
  assert.equal((await json(port, "/api/health")).status, 200);
});

test("a sonda do lançador responde null quando o serviço corta a resposta no meio", async () => {
  const cortado = createServer((_pedido, resposta) => {
    resposta.writeHead(200, { "content-type": "application/json", "content-length": "500" });
    resposta.write('{"ok":');
    setTimeout(() => resposta.socket.destroy(), 20);
  });
  await new Promise((resolve) => cortado.listen(0, "127.0.0.1", resolve));
  try {
    assert.equal(await probe(cortado.address().port, 3000), null);
  } finally {
    cortado.closeAllConnections();
    await new Promise((resolve) => cortado.close(resolve));
  }
});

test("quando o navegador não abre, o lançador avisa no log em vez de calar", async () => {
  const linhas = [];
  openBrowser("http://127.0.0.1:1/", { PATH: "/nada" }, (linha) => linhas.push(linha));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(linhas.length, 1);
  assert.match(linhas[0], /Nao consegui abrir o navegador.*http:\/\/127\.0\.0\.1:1\//);
});
