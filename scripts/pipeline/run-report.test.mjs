// O fio do `run.mjs` ate o relator, nos caminhos que implantam, SEM rodar o pipeline: `main()` instalaria dependencias,
// rodaria todos os testes e faria ssh na producao. Aqui entram as pecas reais que ele liga, uma etapa de verdade (um
// `node -e`) pelo `runStep`, o estado da execucao com o gancho do relator e o `drain` de antes de cada saida, contra
// uma API falsa em `node:http` que so aceita o instantaneo final com o log inteiro.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gate, PipelineInterrupted, reportInterruptions, runGroups, runStep, startDeployReport } from "./run.mjs";
import { planFor } from "./plan.mjs";
import { createRunState } from "./run-state.mjs";

const KEY = "bdk_PLANTED-secret_key0123456789";
const ESC = "\\u001b";

async function fakeApi() {
  const requests = [];
  const logs = new Map();
  const sockets = new Set();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ url: req.url, raw, body });
      const answer = (status, json) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      const log = /\/steps\/([^/]+)\/log$/.exec(req.url);
      if (log) {
        const entry = logs.get(log[1]) ?? { size: 0, text: "" };
        logs.set(log[1], entry);
        if (body.offset > entry.size) return answer(409, { size: entry.size });
        if (body.offset === entry.size) {
          entry.size += body.bytes;
          entry.text += body.text;
        }
        return answer(200, { size: entry.size });
      }
      if (body.status !== "running") {
        const missing = body.sessions.flatMap((session) => session.steps).some((step) => step.logBytes > (logs.get(step.id)?.size ?? 0));
        if (missing) return answer(409, { error: "log incompleto" });
      }
      return answer(200, { taskId: "task-1", created: true });
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    logs,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const node = (script) => ({ command: process.execPath, args: ["-e", script] });

test("uma execucao que implanta sobe o log de cada etapa, ja sem a chave, e o instantaneo final so entra depois dele", async () => {
  const root = mkdtempSync(join(tmpdir(), "braid-run-report-"));
  const api = await fakeApi();
  try {
    const logDir = join(root, "logs");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(logDir, { recursive: true });
    // O mesmo que o `main` faz: relator de `startDeployReport`, ligado ao estado pelo `onChange`.
    const report = startDeployReport({}, logDir, { target: { url: api.url, key: KEY } });
    assert.ok(report, "uma execucao que implanta tem relator");
    const state = createRunState({
      dir: logDir,
      sha: "c".repeat(40),
      message: "feat: algo",
      groups: [
        { id: "gate", title: "Verificações", steps: [{ name: "unit" }] },
        { id: "publish", title: "Publicação e deploy", steps: [{ name: "deploy" }] },
      ],
      onChange: report.observe,
    });
    const context = { cwd: root, env: { PATH: process.env.PATH }, logDir, reporter: state };

    const unit = await runStep(
      { name: "unit", ...node(`console.log("chave ${KEY}"); console.log("${ESC}[32mok${ESC}[0m acao"); console.error("erro no stderr")`) },
      context,
    );
    const deploy = await runStep(
      { name: "deploy", ...node(`process.stdout.write("Authorization: Bearer abc.DEF-123_456~x\\nfim sem quebra")`) },
      context,
    );
    assert.equal(unit.ok && deploy.ok, true);
    state.finish("passed", "Implantado.");
    await report.drain();

    // stdout e stderr vao ao mesmo arquivo por dois pipes: a ordem entre eles nao e garantida.
    assert.ok(api.logs.get("unit").text.split("\n").includes("chave ***"));
    assert.ok(api.logs.get("unit").text.includes("\u001b[32mok\u001b[0m acao"));
    assert.ok(api.logs.get("unit").text.includes("erro no stderr"));
    assert.equal(api.logs.get("deploy").text, "Authorization: ***\nfim sem quebra");
    assert.ok(!api.requests.some((request) => request.raw.includes(KEY)));
    const finals = api.requests.filter((request) => request.body?.status === "completed");
    assert.equal(finals.length, 1);
    const [unitStep, deployStep] = finals[0].body.sessions.flatMap((session) => session.steps);
    assert.ok(unitStep.logBytes > 0 && deployStep.logBytes > 0);
    assert.equal(api.logs.get("unit").size, unitStep.logBytes);
    assert.equal(api.logs.get("deploy").size, deployStep.logBytes);
    assert.ok(api.requests.findLastIndex((request) => request.url.endsWith("/log")) < api.requests.indexOf(finals[0]));
  } finally {
    await api.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("os modos que nao implantam nao tem relator", () => {
  for (const options of [{ dryRun: true }, { gateOnly: true }, { noDeploy: true }]) {
    assert.equal(startDeployReport(options, "/nao-importa", { target: { url: "http://127.0.0.1:1", key: KEY } }), null);
  }
});

test("todo nome de etapa que o pipeline monta serve de identidade na rota do log (a rota recusa o resto com 400)", () => {
  // O mesmo padrao do id da etapa na rota `PUT /api/deploy-report/runs/{runId}/steps/{stepId}/log`.
  const stepIdPattern = /^[A-Za-z0-9._:-]{1,128}$/;
  for (const mobileTests of [true, false]) {
    for (const extension of [true, false]) {
      for (const options of [{}, { noApp: true }, { noDeploy: true }, { gateOnly: true }]) {
        const names = runGroups({ mobileTests, extension }, options, { workers: 4 }).flatMap((group) => group.steps.map((step) => step.name));
        assert.ok(names.length > 0);
        for (const name of names) assert.match(name, stepIdPattern);
      }
    }
  }
});

// ---------------------------------------------------------------- SIGTERM e SIGINT

/** O processo falso do teste: guarda os ouvintes, e o `die` registra com que sinal o pipeline saiu. */
function fakeProcess() {
  const handlers = new Map();
  const deaths = [];
  return {
    handlers,
    deaths,
    proc: {
      on: (signal, handler) => handlers.set(signal, handler),
      removeListener: (signal) => handlers.delete(signal),
    },
    die: (signal) => deaths.push(signal),
  };
}

test("SIGTERM e SIGINT fecham a execucao como interrompida, sobem o instantaneo com o log e so entao saem com o sinal", async () => {
  const root = mkdtempSync(join(tmpdir(), "braid-run-interrupt-"));
  const api = await fakeApi();
  try {
    const { mkdirSync } = await import("node:fs");
    for (const signal of ["SIGTERM", "SIGINT"]) {
      api.requests.length = 0;
      api.logs.clear();
      const logDir = join(root, signal);
      mkdirSync(logDir, { recursive: true });
      const report = startDeployReport({}, logDir, { target: { url: api.url, key: KEY } });
      const state = createRunState({
        dir: logDir,
        sha: "d".repeat(40),
        groups: [{ id: "gate", title: "Verificações", steps: [{ name: "unit" }, { name: "e2e" }, { name: "deploy" }] }],
        onChange: report.observe,
      });
      const fake = fakeProcess();
      reportInterruptions({ proc: fake.proc, run: () => state, report: () => report, die: fake.die });
      await runStep({ name: "unit", ...node(`console.log("rodando ${signal}")`) }, { cwd: root, env: { PATH: process.env.PATH }, logDir, reporter: state });
      state.stepStarted("e2e");

      assert.deepEqual([...fake.handlers.keys()].sort(), ["SIGINT", "SIGTERM"]);
      await fake.handlers.get(signal)(signal);

      assert.deepEqual(fake.deaths, [signal]);
      const finals = api.requests.filter((request) => request.body?.status === "interrupted");
      assert.equal(finals.length, 1);
      assert.match(finals[0].body.conclusion, new RegExp(signal));
      const steps = finals[0].body.sessions[0].steps;
      assert.deepEqual(steps.map((step) => step.state), ["passed", "stopped", "pending"]);
      assert.ok(steps[0].logBytes > 0);
      assert.equal(api.logs.get("unit").size, steps[0].logBytes);
    }
  } finally {
    await api.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("um segundo sinal durante o esvaziamento sai na hora, e sem execucao ativa o sinal sai sem esperar nada", async () => {
  const stuck = fakeProcess();
  let finished = 0;
  let drains = 0;
  reportInterruptions({
    proc: stuck.proc,
    run: () => ({ finish: () => finished++ }),
    report: () => ({ drain: () => new Promise(() => drains++) }),
    die: stuck.die,
  });
  const first = stuck.handlers.get("SIGTERM")("SIGTERM");
  await Promise.resolve();
  assert.deepEqual(stuck.deaths, []);
  await stuck.handlers.get("SIGINT")("SIGINT");
  assert.deepEqual(stuck.deaths, ["SIGINT"]);
  assert.deepEqual([finished, drains], [1, 1]);
  void first;

  const idle = fakeProcess();
  reportInterruptions({ proc: idle.proc, run: () => null, report: () => null, die: idle.die });
  await idle.handlers.get("SIGTERM")("SIGTERM");
  assert.deepEqual(idle.deaths, ["SIGTERM"]);
});

test("um relator ou estado que quebram nao seguram a saida", async () => {
  const broken = fakeProcess();
  reportInterruptions({
    proc: broken.proc,
    run: () => ({ finish: () => { throw new Error("disco cheio"); } }),
    report: () => ({ drain: () => Promise.reject(new Error("rede")) }),
    die: broken.die,
  });
  await broken.handlers.get("SIGTERM")("SIGTERM");
  assert.deepEqual(broken.deaths, ["SIGTERM"]);
});

// ---------------------------------------------------------------- a primeira interrupcao cancela o trabalho

test("depois da interrupcao nenhuma etapa nova inicia, e a que roda recebe o sinal", async () => {
  const root = mkdtempSync(join(tmpdir(), "braid-run-cancel-"));
  try {
    const { mkdirSync } = await import("node:fs");
    const logDir = join(root, "logs");
    mkdirSync(logDir, { recursive: true });
    const marker = join(root, "iniciou");
    const state = createRunState({ dir: logDir, sha: "e".repeat(40), groups: [{ id: "g", title: "G", steps: [{ name: "novo" }, { name: "longo" }] }] });

    // Ja interrompida: o comando nem e lancado, e o estado nao ganha etapa.
    const stopped = new AbortController();
    stopped.abort();
    const refused = await runStep(
      { name: "novo", ...node(`require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`) },
      { cwd: root, env: { PATH: process.env.PATH }, logDir, reporter: state, interrupt: stopped.signal },
    );
    assert.equal(refused.ok, false);
    assert.equal(refused.aborted, true);
    assert.equal(existsSync(marker), false);
    assert.equal(state.state.groups[0].steps[0].status, "pending");

    // Interrompida no meio: o grupo de processos da etapa recebe SIGTERM e a etapa volta sem esperar o fim do comando.
    const live = new AbortController();
    const running = runStep(
      { name: "longo", ...node("setInterval(() => {}, 1000)") },
      { cwd: root, env: { PATH: process.env.PATH }, logDir, reporter: state, interrupt: live.signal },
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    live.abort();
    const started = Date.now();
    const result = await running;
    assert.ok(Date.now() - started < 5000);
    assert.equal(result.ok, false);
    assert.equal(result.aborted, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o gate interrompido nao inicia grupo nenhum: lanca a interrupcao em vez de falhar ou passar", async () => {
  const root = mkdtempSync(join(tmpdir(), "braid-run-gate-"));
  try {
    const stopped = new AbortController();
    stopped.abort();
    await assert.rejects(
      gate(planFor({ files: null }), { cwd: root, env: {}, logDir: root, interrupt: stopped.signal }, 1),
      PipelineInterrupted,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o primeiro sinal fecha o estado, cancela o trabalho e so entao esvazia o relato, com o prazo curto da parada", async () => {
  const fake = fakeProcess();
  const order = [];
  let deadline;
  reportInterruptions({
    proc: fake.proc,
    run: () => ({ finish: () => order.push("finish") }),
    report: () => ({ drain: (options) => { order.push("drain"); deadline = options?.timeoutMs; return Promise.resolve(); } }),
    interrupt: () => order.push("cancel"),
    die: fake.die,
  });
  await fake.handlers.get("SIGTERM")("SIGTERM");
  assert.deepEqual(order, ["finish", "cancel", "drain"]);
  assert.ok(deadline > 0 && deadline <= 60_000, `prazo ${deadline}`);
  assert.deepEqual(fake.deaths, ["SIGTERM"]);
});
