// O relator do deploy (report.mjs) contra uma API falsa em `node:http`, na porta 0. Nenhum teste toca a rede de
// verdade nem o 1Password: o ambiente dos processos filhos passa por `withoutReportSecrets`.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createDeployReporter,
  isLinkedWorktree,
  productionGatewayUrl,
  readReportTarget,
  redact,
  reportsRun,
  resolveReportTarget,
  snapshotOf,
  triggerOf,
  withoutReportSecrets,
} from "./report.mjs";
import { createRunState } from "./run-state.mjs";

const SHA = "a".repeat(40);
const KEY = "bdk_PLANTED-secret_key0123456789";
const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAST = { initialMs: 5, maxMs: 15 };

const GROUPS = [
  { id: "setup", title: "Preparação", steps: [{ name: "install" }] },
  { id: "publish", title: "Publicação e deploy", steps: [{ name: "deploy" }, { name: "apk-drive", soft: true }] },
];

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "braid-report-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function newState(dir, options = {}) {
  return createRunState({ dir, sha: SHA, message: "feat: algo", groups: GROUPS, ...options });
}

function reply(res, status, body = { taskId: "task-1", created: true }) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function fakeApi(handler = (_request, res) => reply(res, 200)) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const record = { method: req.method, url: req.url, headers: req.headers, raw, body: raw ? JSON.parse(raw) : null };
      requests.push(record);
      // O cliente que fecha o socket antes de a resposta sair (um pedido abortado) fica registrado.
      res.on("close", () => {
        record.closed = !res.writableFinished;
      });
      handler(record, res, requests.length);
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
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function waitFor(condition, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("a condicao nao se cumpriu a tempo");
}

function makeReporter(api, overrides = {}) {
  const warnings = [];
  const reporter = createDeployReporter({
    target: { url: api.url, key: KEY },
    runId: "run-1",
    trigger: "manual",
    warn: (message) => warnings.push(message),
    heartbeatMs: 60_000,
    backoff: FAST,
    ...overrides,
  });
  return { reporter, warnings };
}

// ---------------------------------------------------------------- modos e configuracao

test("so as execucoes que implantam sao relatadas", () => {
  assert.equal(reportsRun({}), true);
  assert.equal(reportsRun({ ifChanged: true }), true);
  assert.equal(reportsRun({ noApp: true }), true);
  assert.equal(reportsRun({ dryRun: true }), false);
  assert.equal(reportsRun({ gateOnly: true }), false);
  assert.equal(reportsRun({ noDeploy: true }), false);
});

test("a volta do timer e `timer` e a manual e `manual`", () => {
  assert.equal(triggerOf({ ifChanged: true }), "timer");
  assert.equal(triggerOf({ ifChanged: false }), "manual");
});

test("o destino pede endereco http(s) e chave com o prefixo bdk_", () => {
  assert.deepEqual(readReportTarget({ DEPLOY_REPORT_API_URL: "https://auth.example.test/", DEPLOY_REPORT_DEVICE_KEY: KEY }), {
    state: "ready",
    url: "https://auth.example.test",
    key: KEY,
  });
  assert.equal(readReportTarget({}).state, "absent");
  assert.equal(readReportTarget({ DEPLOY_REPORT_API_URL: "", DEPLOY_REPORT_DEVICE_KEY: "" }).state, "absent");
  assert.equal(readReportTarget({ DEPLOY_REPORT_API_URL: "https://x.test" }).state, "partial");
  assert.equal(readReportTarget({ DEPLOY_REPORT_DEVICE_KEY: KEY }).state, "partial");
  assert.equal(readReportTarget({ DEPLOY_REPORT_API_URL: "ftp://x.test", DEPLOY_REPORT_DEVICE_KEY: KEY }).state, "invalid");
  assert.equal(readReportTarget({ DEPLOY_REPORT_API_URL: "nao e url", DEPLOY_REPORT_DEVICE_KEY: KEY }).state, "invalid");
  assert.equal(readReportTarget({ DEPLOY_REPORT_API_URL: "https://x.test", DEPLOY_REPORT_DEVICE_KEY: "abc123456789" }).state, "invalid");
});

test("o destino remoto exige https: http so vale em loopback", () => {
  const read = (url) => readReportTarget({ DEPLOY_REPORT_API_URL: url, DEPLOY_REPORT_DEVICE_KEY: KEY });
  for (const url of ["http://127.0.0.1:3000", "http://localhost:8080/", "http://[::1]:3000", "http://app.localhost:3000", "https://auth.example.test"]) {
    assert.equal(read(url).state, "ready", url);
  }
  for (const url of ["http://auth.example.test", "http://192.168.0.10:3000", "http://10.0.0.1", "http://0.0.0.0:3000", "http://127.0.0.1.example.test"]) {
    const target = read(url);
    assert.equal(target.state, "invalid", url);
    assert.match(target.reason, /https/);
  }
});

test("sem o par configurado ha um unico aviso e nenhum destino", async () => {
  const warnings = [];
  const target = await resolveReportTarget({ env: {}, linkedWorktree: false, warn: (message) => warnings.push(message) });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /DEPLOY_REPORT_DEVICE_KEY/);
  assert.match(warnings[0], /pipeline_prod/);
  assert.match(warnings[0], /PIPELINE_OP_SERVICE_ACCOUNT_TOKEN/);
});

test("o endereco sem a chave avisa configuracao incompleta", async () => {
  const warnings = [];
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { DEPLOY_REPORT_API_URL: "https://x.test" },
    warn: (message) => warnings.push(message),
  });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /DEPLOY_REPORT_DEVICE_KEY/);
});

test("uma chave dada no ambiente sem o endereco nao vai a producao", async () => {
  const warnings = [];
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { DEPLOY_REPORT_DEVICE_KEY: KEY, PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_pipeline", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: async () => assert.fail("a chave do ambiente nao consulta o 1Password"),
  });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /incompleta: falta DEPLOY_REPORT_API_URL/);
});

test("uma worktree nao le a chave de producao nem envia a um endereco que nao seja local", async () => {
  const pair = { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_pipeline", PIPELINE_OP_ENVIRONMENT_ID: "env" };
  const outside = [
    pair,
    { ...pair, DEPLOY_REPORT_API_URL: "http://127.0.0.1:3102" },
    { DEPLOY_REPORT_DEVICE_KEY: KEY, DEPLOY_REPORT_API_URL: productionGatewayUrl() },
  ];
  for (const env of outside) {
    const warnings = [];
    const target = await resolveReportTarget({
      env,
      linkedWorktree: true,
      warn: (message) => warnings.push(message),
      loadEnvironment: async () => assert.fail("uma worktree nao le a chave de producao"),
    });
    assert.equal(target, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /worktree/);
  }
  const local = await resolveReportTarget({
    env: { DEPLOY_REPORT_DEVICE_KEY: KEY, DEPLOY_REPORT_API_URL: "http://127.0.0.1:3102" },
    linkedWorktree: true,
    warn: () => assert.fail("nao devia avisar"),
  });
  assert.equal(local.url, "http://127.0.0.1:3102");
});

test("a worktree ligada e a que tem o `.git` em arquivo", () => {
  const { dir, done } = scratch();
  try {
    assert.equal(isLinkedWorktree(dir), false);
    writeFileSync(join(dir, ".git"), "gitdir: /algum/lugar\n");
    assert.equal(isLinkedWorktree(dir), true);
  } finally {
    done();
  }
});

test("a chave do 1Password liga a producao no endereco versionado, sem endereco no Environment", async () => {
  assert.equal(productionGatewayUrl(), "https://auth.braidapp.site");
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_pipeline", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: () => assert.fail("nao devia avisar"),
    loadEnvironment: async () => ({ env: { DEPLOY_REPORT_DEVICE_KEY: KEY }, environment: "pipeline_prod" }),
  });
  assert.deepEqual(target, { url: "https://auth.braidapp.site", key: KEY, secrets: [KEY] });
});

test("o ambiente resolve sem consultar o 1Password", async () => {
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { DEPLOY_REPORT_API_URL: "http://127.0.0.1:3002", DEPLOY_REPORT_DEVICE_KEY: KEY },
    warn: () => assert.fail("nao devia avisar"),
    loadEnvironment: async () => assert.fail("nao devia chamar o 1Password"),
  });
  assert.deepEqual(target, { url: "http://127.0.0.1:3002", key: KEY, secrets: [] });
});

test("na falta do ambiente, o 1Password entrega o par pelo escopo pipeline-runtime", async () => {
  let asked;
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: () => assert.fail("nao devia avisar"),
    loadEnvironment: async (source) => {
      asked = source;
      return { env: { DEPLOY_REPORT_API_URL: "https://auth.example.test", DEPLOY_REPORT_DEVICE_KEY: KEY } };
    },
  });
  assert.equal(asked.ONEPASSWORD_SCOPE, "pipeline-runtime");
  assert.deepEqual(target, { url: "https://auth.example.test", key: KEY, secrets: [KEY] });
});

test("o par antigo do 1Password nao liga o relato: sem o par do pipeline, o deploy segue sem ele e o aviso diz o par a definir (#461)", async () => {
  const warnings = [];
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { OP_SERVICE_ACCOUNT_TOKEN: "ops_token", OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: async () => assert.fail("nao devia chamar o 1Password"),
  });
  assert.equal(target, null);
  assert.match(warnings.join("\n"), /PIPELINE_OP_SERVICE_ACCOUNT_TOKEN, PIPELINE_OP_ENVIRONMENT_ID/);
});

test("os valores de segredo que o 1Password carregou (e so os do escopo) viram segredos a esconder no log", async () => {
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: () => assert.fail("nao devia avisar"),
    loadEnvironment: async () => ({
      env: {
        DEPLOY_REPORT_API_URL: "https://auth.example.test",
        DEPLOY_REPORT_DEVICE_KEY: KEY,
        OUTRO_TOKEN: "token-do-escopo-123",
        PATH: "/usr/bin:/bin:/home/quem-roda",
        CURTO_SECRET: "abc",
      },
      keys: ["DEPLOY_REPORT_API_URL", "DEPLOY_REPORT_DEVICE_KEY", "OUTRO_TOKEN", "CURTO_SECRET"],
    }),
  });
  assert.deepEqual(target.secrets, [KEY, "token-do-escopo-123"]);
});

test("1Password fora do ar desliga o relato com aviso e sem derrubar", async () => {
  const warnings = [];
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: async () => {
      throw new Error("[1Password] caiu");
    },
  });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /caiu/);
});

test("clone sem dependencias instaladas: o aviso diz para instalar e que o relato volta na proxima execucao; a chave do ambiente nao depende do SDK", async () => {
  const warnings = [];
  const missing = Object.assign(new Error("Cannot find package '@1password/sdk' imported from /clone/scripts/onepassword/loader.mjs"), { code: "ERR_MODULE_NOT_FOUND" });
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: async () => {
      throw missing;
    },
  });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /pnpm install/);
  assert.match(warnings[0], /proxima execucao/);

  // Pelo ambiente o carregador nem e importado.
  let loads = 0;
  const direct = await resolveReportTarget({
    linkedWorktree: false,
    env: { DEPLOY_REPORT_API_URL: "https://auth.example.test", DEPLOY_REPORT_DEVICE_KEY: KEY, PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    loadEnvironment: async () => {
      loads++;
      throw missing;
    },
  });
  assert.equal(direct.key, KEY);
  assert.equal(loads, 0);
});

test("1Password que nao responde estoura o prazo duro e desliga o relato", async () => {
  const warnings = [];
  let lingering = false;
  const started = Date.now();
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: () => new Promise(() => {}),
    deadlineMs: 40,
    onLingering: () => {
      lingering = true;
    },
  });
  assert.equal(target, null);
  assert.ok(Date.now() - started < 2000);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /prazo/);
  assert.equal(lingering, true);
});

test("o 1Password sem o par no Environment avisa uma vez", async () => {
  const warnings = [];
  const target = await resolveReportTarget({
    linkedWorktree: false,
    env: { PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_token", PIPELINE_OP_ENVIRONMENT_ID: "env" },
    warn: (message) => warnings.push(message),
    loadEnvironment: async () => ({ env: {} }),
  });
  assert.equal(target, null);
  assert.equal(warnings.length, 1);
});

test("as etapas do pipeline nao herdam o 1Password nem a chave do relato", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/home/x",
    OP_SERVICE_ACCOUNT_TOKEN: "ops_token",
    OP_ENVIRONMENT_ID: "env",
    DEPLOY_REPORT_API_URL: "https://x.test",
    DEPLOY_REPORT_DEVICE_KEY: KEY,
    PIPELINE_OP_SERVICE_ACCOUNT_TOKEN: "ops_pipeline",
    PIPELINE_OP_ENVIRONMENT_ID: "env",
    TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN: "ops_transcriber",
    TRANSCRIBER_OP_ENVIRONMENT_ID: "env",
    TRANSCRIBER_DEVICE_KEY: KEY,
    TRANSCRIBER_API_URL: "https://x.test",
    HF_TOKEN: "hf",
    AUTH_OP_SERVICE_ACCOUNT_TOKEN: "ops_auth",
    WORKER_OP_ENVIRONMENT_ID: "env",
    BRAID_PIPELINE_DIR: "/clone",
  };
  assert.deepEqual(withoutReportSecrets(env), { PATH: "/usr/bin", HOME: "/home/x", BRAID_PIPELINE_DIR: "/clone" });
  assert.equal(env.OP_SERVICE_ACCOUNT_TOKEN, "ops_token");
});

// ---------------------------------------------------------------- estado e instantaneo

test("o estado avisa o gancho `onChange` no comeco e a cada transicao, e um gancho que quebra nao derruba", () => {
  const { dir, done } = scratch();
  try {
    const seen = [];
    const run = newState(dir, {
      onChange: (state) => {
        seen.push(`${state.status}:${state.groups[0].steps[0].status}`);
        throw new Error("gancho quebrado");
      },
    });
    assert.deepEqual(seen, ["running:pending"]);
    run.stepStarted("install");
    run.stepFinished("install", { ok: true });
    run.finish("passed", "ok");
    assert.deepEqual(seen, ["running:pending", "running:running", "running:passed", "passed:passed"]);
  } finally {
    done();
  }
});

test("o instantaneo segue o contrato estrito do deploy", () => {
  const { dir, done } = scratch();
  try {
    let tick = Date.parse("2026-12-04T10:00:00.000Z");
    const run = newState(dir, { now: () => (tick += 1000) });
    run.stepStarted("install");
    run.stepFinished("install", { ok: true });
    run.stepStarted("apk-drive");
    run.stepFinished("apk-drive", { ok: false, note: "sem rclone" });
    run.finish("failed", "O deploy falhou.");
    assert.deepEqual(snapshotOf(run.state, { trigger: "timer" }), {
      commit: SHA,
      message: "feat: algo",
      trigger: "timer",
      startedAt: "2026-12-04T10:00:01.000Z",
      finishedAt: "2026-12-04T10:00:06.000Z",
      status: "failed",
      conclusion: "O deploy falhou.",
      sessions: [
        {
          id: "setup",
          title: "Preparação",
          steps: [
            {
              id: "install",
              name: "install",
              state: "passed",
              light: false,
              startedAt: "2026-12-04T10:00:02.000Z",
              finishedAt: "2026-12-04T10:00:03.000Z",
              note: null,
              logBytes: 0,
            },
          ],
        },
        {
          id: "publish",
          title: "Publicação e deploy",
          steps: [
            { id: "deploy", name: "deploy", state: "skipped", light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0 },
            {
              id: "apk-drive",
              name: "apk-drive",
              state: "warning",
              light: true,
              startedAt: "2026-12-04T10:00:04.000Z",
              finishedAt: "2026-12-04T10:00:05.000Z",
              note: "sem rclone",
              logBytes: 0,
            },
          ],
        },
      ],
    });
  } finally {
    done();
  }
});

test("`passed` vira `completed` e a identidade da etapa e o nome", () => {
  const { dir, done } = scratch();
  try {
    const run = newState(dir);
    run.finish("passed", "Implantado.");
    const snapshot = snapshotOf(run.state, { trigger: "manual" });
    assert.equal(snapshot.status, "completed");
    assert.equal(snapshot.sessions[1].steps[1].id, "apk-drive");
  } finally {
    done();
  }
});

test("`interrupted` segue como `interrupted`; a etapa que rodava fica parada e a que nunca rodou continua na fila", () => {
  const { dir, done } = scratch();
  try {
    let tick = Date.parse("2026-12-04T10:00:00.000Z");
    const run = newState(dir, { now: () => (tick += 1000) });
    run.stepStarted("install");
    run.stepFinished("install", { ok: true });
    run.stepStarted("deploy");
    run.finish("interrupted", "O pipeline foi interrompido (SIGTERM).");

    const snapshot = snapshotOf(run.state, { trigger: "timer" });
    assert.equal(snapshot.status, "interrupted");
    assert.equal(snapshot.conclusion, "O pipeline foi interrompido (SIGTERM).");
    assert.equal(snapshot.finishedAt, "2026-12-04T10:00:05.000Z");
    assert.deepEqual(
      snapshot.sessions.flatMap((session) => session.steps).map((step) => [step.id, step.state, step.finishedAt]),
      [
        ["install", "passed", "2026-12-04T10:00:03.000Z"],
        ["deploy", "stopped", "2026-12-04T10:00:05.000Z"],
        ["apk-drive", "pending", null],
      ],
    );
  } finally {
    done();
  }
});

test("depois de interrompida a execucao nao muda mais: o filho que morre tarde nao vira falha nem passou", () => {
  const { dir, done } = scratch();
  try {
    const run = newState(dir);
    run.stepStarted("deploy");
    run.finish("interrupted", "O pipeline foi interrompido (SIGTERM).");

    run.stepFinished("deploy", { ok: false });
    run.stepStarted("apk-drive");
    run.stepSkipped("apk-drive", "nada novo");

    assert.deepEqual(run.state.groups[1].steps.map((step) => step.status), ["stopped", "pending"]);
  } finally {
    done();
  }
});

// ---------------------------------------------------------------- redacao

test("a redacao troca chave, Bearer e valores de segredo por ***", () => {
  const text = `chave ${KEY} e Authorization: Bearer abc.DEF-123_456~x e o segredo super-segredo-do-vault fim`;
  const out = redact(text, ["super-segredo-do-vault", ""]);
  assert.equal(out, "chave *** e Authorization: *** e o segredo *** fim");
  assert.equal(redact("nada a esconder aqui", []), "nada a esconder aqui");
});

// ---------------------------------------------------------------- o relator contra a API falsa

test("a tarefa e criada no comeco, com os campos exatos, e a chave vai no Bearer", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api);
    let tick = Date.parse("2026-12-04T10:00:00.000Z");
    newState(dir, { now: () => (tick += 1000), onChange: reporter.observe });
    await reporter.drain();
    assert.equal(api.requests.length, 1);
    const [request] = api.requests;
    assert.equal(request.method, "PUT");
    assert.equal(request.url, "/api/deploy-report/runs/run-1");
    assert.equal(request.headers.authorization, `Bearer ${KEY}`);
    assert.match(request.headers["content-type"], /application\/json/);
    assert.deepEqual(Object.keys(request.body).sort(), [
      "commit", "conclusion", "finishedAt", "message", "sessions", "startedAt", "status", "trigger",
    ]);
    assert.equal(request.body.commit, SHA);
    assert.equal(request.body.status, "running");
    assert.equal(request.body.trigger, "manual");
    assert.equal(request.body.finishedAt, null);
    assert.equal(request.body.sessions.length, 2);
    assert.deepEqual(request.body.sessions[1].steps[1], {
      id: "apk-drive", name: "apk-drive", state: "pending", light: true, startedAt: null, finishedAt: null, note: null, logBytes: 0,
    });
    assert.deepEqual(warnings, []);
  } finally {
    await api.close();
    done();
  }
});

test("acompanha as transicoes ate `completed`", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api);
    const run = newState(dir, { onChange: reporter.observe });
    run.stepStarted("install");
    await waitFor(() => api.requests.some((request) => request.body.sessions[0].steps[0].state === "running"));
    run.stepFinished("install", { ok: true });
    run.stepStarted("deploy");
    run.stepFinished("deploy", { ok: true });
    run.stepSkipped("apk-drive", "nada novo");
    run.finish("passed", "Implantado.");
    await reporter.drain();
    const last = api.requests.at(-1).body;
    assert.equal(last.status, "completed");
    assert.equal(last.conclusion, "Implantado.");
    assert.ok(last.finishedAt);
    assert.deepEqual(last.sessions.flatMap((session) => session.steps.map((step) => step.state)), ["passed", "passed", "passed"]);
    for (const request of api.requests) assert.equal(request.url, "/api/deploy-report/runs/run-1");
  } finally {
    await api.close();
    done();
  }
});

test("termina `failed` quando o pipeline falha", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api);
    const run = newState(dir, { onChange: reporter.observe });
    run.stepStarted("install");
    run.stepFinished("install", { ok: false });
    run.finish("failed", "A instalação das dependências falhou.");
    await reporter.drain();
    const last = api.requests.at(-1).body;
    assert.equal(last.status, "failed");
    assert.equal(last.conclusion, "A instalação das dependências falhou.");
    assert.equal(last.sessions[0].steps[0].state, "failed");
    assert.equal(last.sessions[1].steps[0].state, "skipped");
  } finally {
    await api.close();
    done();
  }
});

test("manda um batimento enquanto roda e para ao terminar", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api, { heartbeatMs: 20 });
    const run = newState(dir, { onChange: reporter.observe });
    await waitFor(() => api.requests.length >= 4);
    for (const request of api.requests) assert.equal(request.body.status, "running");
    run.finish("passed", "ok");
    await reporter.drain();
    const total = api.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(api.requests.length, total);
    assert.equal(api.requests.at(-1).body.status, "completed");
  } finally {
    await api.close();
    done();
  }
});

test("a API reiniciando no meio (503) so atrasa: o relato se completa quando ela volta", async () => {
  const api = await fakeApi((_request, res, count) => reply(res, count <= 3 ? 503 : 200));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api);
    const run = newState(dir, { onChange: reporter.observe });
    run.finish("passed", "ok");
    await reporter.drain();
    assert.ok(api.requests.length >= 4);
    assert.equal(api.requests.at(-1).body.status, "completed");
    assert.ok(warnings.length <= 1);
  } finally {
    await api.close();
    done();
  }
});

test("429, 404, 409 e queda de conexao tambem repetem", async () => {
  const statuses = [429, 404, 409];
  const api = await fakeApi((_request, res, count) => {
    if (count === 4) return res.socket.destroy();
    reply(res, statuses[count - 1] ?? 200);
  });
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api);
    newState(dir, { onChange: reporter.observe });
    await reporter.drain();
    assert.equal(api.requests.length, 5);
  } finally {
    await api.close();
    done();
  }
});

test("403 desliga o relator com aviso e nada mais e enviado", async () => {
  const api = await fakeApi((_request, res) => reply(res, 403, { error: "forbidden" }));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api);
    const run = newState(dir, { onChange: reporter.observe });
    await reporter.drain();
    run.stepStarted("install");
    run.finish("passed", "ok");
    await reporter.drain();
    assert.equal(api.requests.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /403/);
  } finally {
    await api.close();
    done();
  }
});

test("410 (a API deu a execucao como interrompida) desliga o relator na hora, sem repetir por 10 minutos", async () => {
  const api = await fakeApi((_request, res) => reply(res, 410, { error: "interrompida" }));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { retryWindowMs: 10 * 60_000 });
    const run = newState(dir, { onChange: reporter.observe });
    await reporter.drain();
    run.stepStarted("install");
    run.finish("passed", "ok");
    const started = Date.now();
    await reporter.drain();
    assert.ok(Date.now() - started < 2000);
    assert.equal(api.requests.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /interrompid/);
    assert.match(warnings[0], /desligado/);
  } finally {
    await api.close();
    done();
  }
});

test("um redirecionamento nao e seguido: o corpo do relato nunca vai para outro endereco e o relato desliga", async () => {
  const elsewhere = await fakeApi();
  const api = await fakeApi((_request, res) => {
    res.writeHead(307, { location: `${elsewhere.url}/api/deploy-report/runs/run-1` });
    res.end();
  });
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { retryWindowMs: 10 * 60_000 });
    newState(dir, { onChange: reporter.observe });
    const started = Date.now();
    await reporter.drain();
    assert.ok(Date.now() - started < 2000);
    assert.equal(api.requests.length, 1);
    assert.equal(elsewhere.requests.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /redirecion/);
  } finally {
    await api.close();
    await elsewhere.close();
    done();
  }
});

test("400 desiste da operacao com aviso, sem repetir", async () => {
  const api = await fakeApi((_request, res) => reply(res, 400, { error: "bad" }));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api);
    newState(dir, { onChange: reporter.observe });
    await reporter.drain();
    assert.equal(api.requests.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /400/);
  } finally {
    await api.close();
    done();
  }
});

test("estourado o prazo de esvaziamento, o drain volta com aviso e nada mais e enviado", async () => {
  const api = await fakeApi((_request, res) => reply(res, 503));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { drainMs: 150, retryWindowMs: 60_000 });
    const run = newState(dir, { onChange: reporter.observe });
    run.finish("failed", "x");
    const started = Date.now();
    await reporter.drain();
    assert.ok(Date.now() - started < 2000);
    assert.ok(warnings.some((message) => /esvaziamento/.test(message)));
    // Deixa assentar o pedido que ja estava no ar quando o prazo estourou (o servidor o conta um instante depois).
    await new Promise((resolve) => setTimeout(resolve, 60));
    const total = api.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(api.requests.length, total);
  } finally {
    await api.close();
    done();
  }
});

test("um pedido pendurado e abortado quando o prazo estoura", async () => {
  const api = await fakeApi(() => {});
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { drainMs: 100, requestTimeoutMs: 60_000 });
    newState(dir, { onChange: reporter.observe });
    // O servidor recebeu o pedido e nao responde: o drain estoura o prazo e o CLIENTE tem de fecha-lo (sem a limpeza do teste).
    await waitFor(() => api.requests.length === 1);
    const started = Date.now();
    await reporter.drain();
    assert.ok(Date.now() - started < 2000);
    assert.ok(warnings.some((message) => /esvaziamento/.test(message)));
    await waitFor(() => api.requests[0].closed === true, 2000);
  } finally {
    await api.close();
    done();
  }
});

test("`drain` aceita um prazo proprio, menor que o do relator", async () => {
  const api = await fakeApi((_request, res) => reply(res, 503));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { drainMs: 60_000, retryWindowMs: 60_000 });
    const run = newState(dir, { onChange: reporter.observe });
    run.finish("failed", "x");
    const started = Date.now();
    await reporter.drain({ timeoutMs: 120 });
    assert.ok(Date.now() - started < 2000);
    assert.ok(warnings.some((message) => /esvaziamento/.test(message)));
  } finally {
    await api.close();
    done();
  }
});

test("esgotada a janela de tentativas, a operacao e abandonada com aviso", async () => {
  const api = await fakeApi((_request, res) => reply(res, 503));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api, { retryWindowMs: 60, drainMs: 5000 });
    newState(dir, { onChange: reporter.observe });
    await reporter.drain();
    assert.ok(warnings.some((message) => /desistiu/.test(message)));
  } finally {
    await api.close();
    done();
  }
});

test("sem destino o relator nao envia nada", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api, { target: Promise.resolve(null) });
    const run = newState(dir, { onChange: reporter.observe });
    run.finish("passed", "ok");
    await reporter.drain();
    assert.equal(api.requests.length, 0);
  } finally {
    await api.close();
    done();
  }
});

test("o destino pode chegar depois: o primeiro relato espera por ele", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    let release;
    const target = new Promise((resolve) => {
      release = () => resolve({ url: api.url, key: KEY });
    });
    const { reporter } = makeReporter(api, { target });
    const run = newState(dir, { onChange: reporter.observe });
    run.stepStarted("install");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(api.requests.length, 0);
    release();
    await reporter.drain();
    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0].body.sessions[0].steps[0].state, "running");
  } finally {
    await api.close();
    done();
  }
});

test("dois deploys do mesmo commit sao duas rotas, e o runId e do relator", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const first = makeReporter(api, { runId: "run-a" }).reporter;
    const second = makeReporter(api, { runId: "run-b" }).reporter;
    assert.equal(first.runId, "run-a");
    newState(join(dir, "a"), { onChange: first.observe });
    newState(join(dir, "b"), { onChange: second.observe });
    await first.drain();
    await second.drain();
    assert.deepEqual(api.requests.map((request) => request.url).sort(), [
      "/api/deploy-report/runs/run-a",
      "/api/deploy-report/runs/run-b",
    ]);
    assert.equal(api.requests[0].body.commit, api.requests[1].body.commit);
  } finally {
    await api.close();
    done();
  }
});

test("uma chave plantada nunca chega a API, nem em nota, mensagem ou conclusao", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    const { reporter } = makeReporter(api, { secrets: ["valor-secreto-carregado"] });
    const run = newState(dir, { message: `chave ${KEY}`, onChange: reporter.observe });
    run.stepStarted("deploy");
    run.stepFinished("deploy", { ok: false, note: "Authorization: Bearer tok_abcdefghij1234 e valor-secreto-carregado" });
    run.finish("failed", `falhou com ${KEY}`);
    await reporter.drain();
    for (const request of api.requests) {
      assert.ok(!request.raw.includes(KEY));
      assert.ok(!request.raw.includes("tok_abcdefghij1234"));
      assert.ok(!request.raw.includes("valor-secreto-carregado"));
    }
    const last = api.requests.at(-1).body;
    assert.equal(last.conclusion, "falhou com ***");
    assert.equal(last.sessions[1].steps[0].note, "Authorization: *** e ***");
  } finally {
    await api.close();
    done();
  }
});

test("um erro enorme nao impede o relato: o texto livre vai cortado, ja sem o segredo, e cabe no corpo da API", async () => {
  // Os tetos da API: 20 mil caracteres por campo e 64 KiB no corpo do estado (o gateway responde 413 acima disso).
  const api = await fakeApi((request, res) => reply(res, request.raw.length > 64 * 1024 ? 413 : 200));
  const { dir, done } = scratch();
  try {
    const { reporter, warnings } = makeReporter(api);
    const huge = `Command failed: pnpm build\n${"erro ".repeat(40_000)}`;
    const run = newState(dir, { message: `assunto ${"m".repeat(100_000)}`, onChange: reporter.observe });
    run.stepStarted("deploy");
    // O corte cai no meio da chave plantada: ela e trocada antes de o texto ser cortado.
    run.stepFinished("deploy", { ok: false, note: `${"n".repeat(1_995)}${KEY}${huge}` });
    run.finish("failed", huge);
    await reporter.drain();
    const last = api.requests.at(-1).body;
    assert.equal(last.status, "failed");
    assert.ok(api.requests.at(-1).raw.length < 64 * 1024);
    for (const text of [last.message, last.conclusion, last.sessions[1].steps[0].note]) {
      assert.equal(text.length, 2_000);
      assert.ok(text.endsWith("…"));
    }
    assert.ok(last.conclusion.startsWith("Command failed: pnpm build\n"));
    assert.ok(!api.requests.some((request) => request.raw.includes("bdk_")));
    assert.deepEqual(warnings, []);
  } finally {
    await api.close();
    done();
  }
});

test("a redacao so age nos campos de texto livre: status e identidades do protocolo ficam como estao", async () => {
  const api = await fakeApi();
  const { dir, done } = scratch();
  try {
    // Um segredo configurado que e igual a um valor do protocolo (estado, id de etapa, nome da sessao).
    const { reporter } = makeReporter(api, { secrets: ["running", "install", "Preparação", "passed"] });
    const run = newState(dir, { message: "running install", onChange: reporter.observe });
    run.stepStarted("install");
    run.stepFinished("install", { ok: true, note: "passed running" });
    run.finish("passed", "install passed");
    await reporter.drain();
    const last = api.requests.at(-1).body;
    assert.equal(last.message, "*** ***");
    assert.equal(last.status, "completed");
    assert.equal(last.conclusion, "*** ***");
    assert.equal(last.sessions[0].title, "Preparação");
    assert.equal(last.sessions[0].steps[0].id, "install");
    assert.equal(last.sessions[0].steps[0].name, "install");
    assert.equal(last.sessions[0].steps[0].state, "passed");
    assert.equal(last.sessions[0].steps[0].note, "*** ***");
  } finally {
    await api.close();
    done();
  }
});

// ---------------------------------------------------------------- processos filhos

function cleanEnv(extra = {}) {
  return { ...withoutReportSecrets(process.env), ...extra };
}

function runChild(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env: cleanEnv(env), stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdout.resume();
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("o processo filho nao saiu no prazo"));
    }, 15_000);
    child.on("close", (code) => {
      clearTimeout(guard);
      resolve({ code, stderr });
    });
  });
}

function childScript(dir, tail) {
  const file = join(dir, "child.mjs");
  writeFileSync(
    file,
    `import { createDeployReporter } from ${JSON.stringify(pathToFileURL(join(HERE, "report.mjs")).href)};
import { createRunState } from ${JSON.stringify(pathToFileURL(join(HERE, "run-state.mjs")).href)};
const reporter = createDeployReporter({
  target: { url: process.env.API_URL, key: ${JSON.stringify(KEY)} },
  runId: "filho",
  trigger: "manual",
  heartbeatMs: 30,
  backoff: { initialMs: 20, maxMs: 40 },
  retryWindowMs: 600000,
  drainMs: 500,
});
const run = createRunState({ dir: process.env.RUN_DIR, sha: ${JSON.stringify(SHA)}, groups: [{ id: "g", title: "G", steps: [{ name: "s" }] }], onChange: reporter.observe });
run.finish("failed", "falhou");
${tail}
`,
  );
  return file;
}

test("API sempre fora e `process.exit(1)` depois do drain: codigo 1, aviso e saida no prazo", async () => {
  const api = await fakeApi((_request, res) => reply(res, 503));
  const { dir, done } = scratch();
  try {
    const started = Date.now();
    const { code, stderr } = await runChild(childScript(dir, "await reporter.drain();\nprocess.exit(1);"), {
      API_URL: api.url,
      RUN_DIR: join(dir, "run"),
    });
    assert.equal(code, 1);
    assert.match(stderr, /esvaziamento/);
    assert.ok(Date.now() - started < 10_000);
    assert.ok(api.requests.length >= 1);
    assert.ok(!stderr.includes(KEY));
  } finally {
    await api.close();
    done();
  }
});

test("API sempre fora e retorno normal: o processo sai com 0 depois do prazo, com aviso", async () => {
  const api = await fakeApi((_request, res) => reply(res, 503));
  const { dir, done } = scratch();
  try {
    const { code, stderr } = await runChild(childScript(dir, "await reporter.drain();"), {
      API_URL: api.url,
      RUN_DIR: join(dir, "run"),
    });
    assert.equal(code, 0);
    assert.match(stderr, /esvaziamento/);
  } finally {
    await api.close();
    done();
  }
});
