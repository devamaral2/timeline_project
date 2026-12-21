// Benchmark local do custo do Auth com o banco crescendo (10 mil, 100 mil e 1 milhao de entidades).
//
// Para cada tamanho: copia os bancos da worktree para uma pasta temporaria (VACUUM INTO; o `.data/` nunca e escrito),
// semeia a copia (seed.mjs), sobe a API e o Auth ja compilados (`dist`) sobre a copia, mede a mesma requisicao pelos
// dois caminhos (API direta com os headers do gateway; e o caminho real: bearer -> Auth -> API), roda as cargas
// concorrentes, escreve o relatorio e APAGA a pasta (servidores parados, copias removidas).
//
// So consultas e insercoes no banco: nenhuma rota de IA (`/api/requests*`, `/api/agent-runs*`, `/api/ai/*`) nem de
// servico externo (`/api/places`). O cliente recusa esses caminhos.
//
// Uso (da raiz da worktree; os segredos vem do 1Password, sem passar por quem roda):
//   node scripts/onepassword/exec.mjs node scripts/bench/run.mjs [--tiers 10000,100000,1000000] [--duration 8]
//     [--samples 300] [--levels 1,10,50,100] [--no-load] [--keep]
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { ADMIN_TAGS, benchId, finishSeed, foreignKeyViolations, openFast, seedApi, seedAuth } from "./seed.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = { api: "api.sqlite", auth: "auth.sqlite", agents: "agents.sqlite" };

// ---------------------------------------------------------------------------------------------------- argumentos
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const TIERS = option("tiers", "10000,100000,1000000").split(",").map(Number);
const LOAD_SECONDS = Number(option("duration", 8));
const SAMPLES = Number(option("samples", 300));
const LEVELS = option("levels", "1,10,50,100").split(",").map(Number);
const WARM = 30;
const SEQUENTIAL_BUDGET_MS = 25_000; // teto de tempo por cenario sequencial (os lentos ficam com menos amostras)
const RUN_LOAD = !flag("no-load");
const KEEP = flag("keep");

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const GATEWAY_KEY = process.env.AUTH_INTERNAL_SERVICE_KEY;
if (!ADMIN_PASSWORD || !GATEWAY_KEY) {
  console.error("Faltam ADMIN_PASSWORD ou AUTH_INTERNAL_SERVICE_KEY: rode via `node scripts/onepassword/exec.mjs node scripts/bench/run.mjs`.");
  process.exit(1);
}
const BAD_TIER = TIERS.find((n) => !Number.isInteger(n) || n < 1000);
if (BAD_TIER !== undefined) {
  console.error(`Tamanho invalido: ${BAD_TIER} (use inteiros >= 1000).`);
  process.exit(1);
}

// ---------------------------------------------------------------------------------------------------- utilitarios
const log = (message) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fmtMs = (ms) => (ms === undefined ? "-" : ms >= 100 ? ms.toFixed(0) : ms >= 10 ? ms.toFixed(1) : ms.toFixed(2));
const fmtBytes = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(2)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : `${(b / 1024).toFixed(0)} KB`);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stats(samples) {
  if (samples.length === 0) return undefined;
  const s = Float64Array.from(samples).sort();
  const at = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  let sum = 0;
  for (const v of s) sum += v;
  return { n: s.length, p50: at(0.5), p90: at(0.9), p99: at(0.99), mean: sum / s.length, max: s[s.length - 1] };
}

const memAvailable = () => Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8"))?.[1] ?? 0) * 1024;
const freeBytes = (dir) => {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
};
const dirSize = (dir) => fs.readdirSync(dir).reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** CPU acumulada de um processo, em segundos (utime + stime de /proc/<pid>/stat). */
function processCpuSeconds(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return (Number(fields[11]) + Number(fields[12])) / 100;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------------------------------- HTTP
const agent = new http.Agent({ keepAlive: true, maxSockets: 1024 });
const FORBIDDEN = /^\/api\/(requests|agent-runs|ai|places)(\/|\?|$)/;

/** Uma requisicao; `ms` vai da escrita ate o ultimo byte da resposta. */
function call(port, method, pathname, headers, body, wantBody = false) {
  if (FORBIDDEN.test(pathname)) throw new Error(`Rota proibida no benchmark (IA ou externa): ${pathname}`);
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const t0 = performance.now();
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: pathname,
        agent,
        headers: { ...headers, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
      },
      (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("data", (chunk) => {
          bytes += chunk.length;
          if (wantBody) chunks.push(chunk);
        });
        res.on("end", () => resolve({ status: res.statusCode, ms: performance.now() - t0, bytes, text: wantBody ? Buffer.concat(chunks).toString("utf8") : undefined }));
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------------------------------- servidores
const children = [];
let workdir;

function startServer(name, script, env) {
  const child = spawn(process.execPath, [path.join(ROOT, script)], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.tail = "";
  const keep = (chunk) => (child.tail = (child.tail + chunk).slice(-4000));
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  child.name = name;
  children.push(child);
  return child;
}

async function waitReady(child, port, pathname) {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`${child.name} saiu (${child.exitCode}):\n${child.tail}`);
    try {
      const res = await call(port, "GET", pathname, {});
      if (res.status === 200) return;
    } catch {
      /* ainda nao escuta */
    }
    await sleep(500);
  }
  throw new Error(`${child.name} nao ficou pronto:\n${child.tail}`);
}

async function stopServers() {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null) continue;
    child.kill("SIGTERM");
    for (let i = 0; i < 40 && child.exitCode === null; i++) await sleep(100);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

async function cleanup() {
  await stopServers();
  agent.destroy(); // fecha as conexoes keep-alive com os servidores que acabaram de parar; o agente segue utilizavel
  if (workdir && !KEEP) fs.rmSync(workdir, { recursive: true, force: true });
  else if (workdir) log(`--keep: bancos mantidos em ${workdir}`);
  workdir = undefined;
}

let exiting = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (exiting) return;
    exiting = true;
    log(`${signal}: parando os servidores e apagando os bancos do benchmark...`);
    cleanup().finally(() => process.exit(130));
  });
}

// ---------------------------------------------------------------------------------------------------- banco
function copyDatabase(name, target) {
  const source = new DatabaseSync(path.join(ROOT, ".data", SOURCE[name]), { readOnly: true });
  try {
    source.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  } finally {
    source.close();
  }
}

function seedTier(n, dir, now) {
  const t0 = performance.now();
  const files = Object.fromEntries(Object.keys(SOURCE).map((name) => [name, path.join(dir, SOURCE[name])]));
  for (const name of Object.keys(SOURCE)) copyDatabase(name, files[name]);

  const auth = openFast(files.auth);
  const admin = auth.prepare("SELECT id FROM users WHERE email = 'admin@admin.com'").get();
  if (!admin) throw new Error("A copia do banco do Auth nao tem admin@admin.com (a worktree foi provisionada?).");
  seedAuth(auth, { n, now });
  finishSeed(auth);
  auth.close();

  const api = openFast(files.api);
  const detail = seedApi(api, { n, adminId: admin.id, now });
  const violations = n <= 100_000 ? foreignKeyViolations(api) : [];
  if (violations.length > 0) throw new Error(`O seed deixou ${violations.length} violacoes de chave estrangeira (ex.: ${JSON.stringify(violations[0])}).`);
  finishSeed(api);
  api.close();

  const counts = new DatabaseSync(files.api, { readOnly: true });
  const rows = {
    tarefas: counts.prepare("SELECT count(*) c FROM tasks").get().c,
    artefatos: counts.prepare("SELECT count(*) c FROM artifacts").get().c,
    projetos: counts.prepare("SELECT count(*) c FROM projects").get().c,
    recorrencias: counts.prepare("SELECT count(*) c FROM recurrences").get().c,
  };
  counts.close();
  return { files, adminId: admin.id, detail, rows, seedSeconds: (performance.now() - t0) / 1000, sizes: { api: fs.statSync(files.api).size, auth: fs.statSync(files.auth).size } };
}

// ---------------------------------------------------------------------------------------------------- sessao do admin
const session = { accessToken: "", refreshToken: "", userId: "", sessionId: "", expiresAt: 0 };

async function jsonCall(port, method, pathname, headers, body) {
  const res = await call(port, method, pathname, headers, body, true);
  return { ...res, json: res.text ? safeJson(res.text) : undefined };
}
const safeJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

async function login(authPort) {
  const res = await jsonCall(authPort, "POST", "/auth/login", {}, { email: "admin@admin.com", password: ADMIN_PASSWORD });
  if (res.status !== 201) throw new Error(`Login do admin devolveu HTTP ${res.status}.`);
  applyTokens(res.json);
  session.expiresAt = Date.now() + (res.json.accessTokenExpiresInSeconds ?? 900) * 1000;
  await identify(authPort);
}
const applyTokens = (tokens) => {
  session.accessToken = tokens.accessToken;
  session.refreshToken = tokens.refreshToken;
};
async function identify(authPort) {
  const me = await jsonCall(authPort, "GET", "/auth/me", { authorization: `Bearer ${session.accessToken}` });
  if (me.status !== 200) throw new Error(`/auth/me devolveu HTTP ${me.status}.`);
  session.userId = me.json.userId;
  session.sessionId = me.json.sessionId;
}
/** Renova o access token (vida de 15 min) antes de um bloco de medicao, sem novo login (o login tem limite). */
async function ensureSession(authPort) {
  if (session.expiresAt - Date.now() > 120_000) return;
  const res = await jsonCall(authPort, "POST", "/auth/token/refresh", {}, { refreshToken: session.refreshToken });
  if (res.status !== 200) throw new Error(`Refresh do token devolveu HTTP ${res.status}.`);
  applyTokens(res.json);
  session.expiresAt = Date.now() + 900_000;
  await identify(authPort);
}

// ---------------------------------------------------------------------------------------------------- cenarios
const enc = encodeURIComponent;

/** As leituras e as escritas, iguais nos dois caminhos. `ctx` traz o tamanho, os contadores e o aleatorio. */
function buildScenarios(ctx) {
  const { n, now, rand, detail } = ctx;
  const from = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const to = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const adminTasks = detail.adminTasks;
  const half = Math.floor(adminTasks / 2);
  // As leituras por id usam so a primeira metade das tarefas do admin; `apagar` usa a segunda, e `editar`, a primeira
  // (editar nao tira a tarefa da leitura). Assim nenhuma leitura cai numa tarefa que o proprio teste apagou.
  const adminTaskId = () => {
    const k = Math.floor(rand() * half);
    return benchId("T", Math.floor(k / 2) * 5 + (k % 2));
  };
  const counters = { create: 0, artifact: 0, project: 0, recurrence: 0, update: 0, remove: 0 };
  const taskAt = (k) => benchId("T", Math.floor(k / 2) * 5 + (k % 2));

  const reads = [
    ["agenda: janela de 14 dias", () => ({ method: "GET", path: `/api/tasks?from=${enc(from)}&to=${enc(to)}&limit=100` })],
    ["agenda: sem janela (100 itens)", () => ({ method: "GET", path: "/api/tasks?limit=100" })],
    ["agenda: filtro por tag", () => ({ method: "GET", path: `/api/tasks?tag=tag${Math.floor(rand() * ADMIN_TAGS)}&limit=100` })],
    ["agenda: filtro por projeto", () => ({ method: "GET", path: `/api/tasks?projectId=${benchId("P", Math.floor(rand() * detail.adminProjects))}&limit=100` })],
    ["acompanhadas: status todo/doing", () => ({ method: "GET", path: "/api/tasks/tracked?status=todo,doing&limit=100" })],
    ["acompanhadas: busca por texto", () => ({ method: "GET", path: `/api/tasks/tracked?q=${enc(`Tarefa bench ${1 + Math.floor(rand() * 99)}`)}&limit=100` })],
    ["tarefa por id", () => ({ method: "GET", path: `/api/tasks/${adminTaskId()}` })],
    ["artefatos: lista (100)", () => ({ method: "GET", path: "/api/artifacts?type=text&limit=100" })],
    ["artefatos: busca por texto", () => ({ method: "GET", path: `/api/artifacts?q=${enc(`Nota bench ${1 + Math.floor(rand() * 99)}`)}&limit=100` })],
    ["projetos: lista", () => ({ method: "GET", path: "/api/projects" })],
    ["recorrencias: lista", () => ({ method: "GET", path: "/api/recurrences" })],
    ["tags: sugestao", () => ({ method: "GET", path: `/api/tags?query=tag${Math.floor(rand() * 20)}&limit=20` })],
  ];

  const startsOn = now.toISOString().slice(0, 10);
  const endsOn = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const writes = [
    ["criar tarefa", () => {
      const c = counters.create++;
      const at = now.getTime() + (c % 5000) * 60_000;
      return { method: "POST", path: "/api/tasks", body: { name: `Escrita ${c}`, startedAt: new Date(at).toISOString(), estimatedFinishAt: new Date(at + 3_600_000).toISOString(), tags: ["bench-escrita"] } };
    }],
    ["criar artefato (nota)", () => ({ method: "POST", path: "/api/artifacts", body: { name: `Nota de escrita ${counters.artifact++}`, data: { body: "Texto da nota criada pelo benchmark." } } })],
    ["criar projeto", () => ({ method: "POST", path: "/api/projects", body: { name: `escrita-${n}-${counters.project++}` } })],
    ["criar recorrencia (30 dias)", () => ({ method: "POST", path: "/api/recurrences", body: { frequency: "daily", interval: 1, timeOfDay: "08:00", timeZone: "America/Sao_Paulo", startsOn, endsOn, template: { name: `Serie de escrita ${counters.recurrence++}` } } })],
    ["editar tarefa", () => ({ method: "PATCH", path: `/api/tasks/${taskAt((counters.update++ * 7919) % half)}`, body: { expectedRevision: 1, name: `Editada ${counters.update}` } })],
    ["apagar tarefa", () => ({ method: "DELETE", path: `/api/tasks/${taskAt(half + ((counters.remove++ * 7919) % half))}` })],
  ];
  return { reads, writes, byName: Object.fromEntries([...reads, ...writes]) };
}

// ---------------------------------------------------------------------------------------------------- medicao
function makeTargets(apiPort, authPort) {
  return {
    "API direta": { port: apiPort, headers: () => ({ "x-auth-gateway-key": GATEWAY_KEY, "x-auth-user-id": session.userId, "x-auth-session-id": session.sessionId }) },
    "via Auth": { port: authPort, headers: () => ({ authorization: `Bearer ${session.accessToken}` }) },
  };
}
const PATHS = ["API direta", "via Auth"];

/** A primeira resposta de erro de cada status vira um exemplo no relatorio (a requisicao repetida traz o corpo). */
const errorExamples = new Map();
async function send(target, request, wantBody = false) {
  const res = await call(target.port, request.method, request.path, target.headers(), request.body, wantBody);
  if (!wantBody && (res.status < 200 || res.status >= 300) && !errorExamples.has(res.status)) {
    errorExamples.set(res.status, "pendente");
    const again = await call(target.port, request.method, request.path, target.headers(), request.body, true);
    errorExamples.set(res.status, `${request.method} ${request.path.slice(0, 90)} -> ${again.status} ${again.text?.slice(0, 160)}`);
  }
  return res;
}
const ok = (status) => status >= 200 && status < 300;

async function sequentialBlock(targets, name, build, kind, authPort) {
  await ensureSession(authPort);
  // Prova: o cenario precisa dar certo nos dois caminhos, e uma leitura precisa devolver dados.
  const probe = {};
  for (const p of PATHS) {
    const r = await send(targets[p], build(), true);
    probe[p] = r;
    if (!ok(r.status)) return { name, kind, failed: `${p}: HTTP ${r.status} ${r.text?.slice(0, 160) ?? ""}` };
  }
  const bytes = probe["API direta"].bytes;
  if (kind === "read" && bytes <= 4) return { name, kind, failed: `resposta vazia (${bytes} B): o seed nao cobre este cenario` };

  const samples = { "API direta": [], "via Auth": [] };
  const errors = { "API direta": {}, "via Auth": {} };
  const budgetEnd = performance.now() + SEQUENTIAL_BUDGET_MS;
  for (let i = 0; i < WARM + SAMPLES; i++) {
    if (i > WARM && performance.now() > budgetEnd) break; // cenario lento: para com as amostras que ja tem
    for (const p of i % 2 === 0 ? PATHS : [...PATHS].reverse()) {
      const r = await send(targets[p], build());
      if (i < WARM) continue;
      if (ok(r.status)) samples[p].push(r.ms);
      else errors[p][r.status] = (errors[p][r.status] ?? 0) + 1;
    }
  }
  return { name, kind, bytes, direct: stats(samples["API direta"]), auth: stats(samples["via Auth"]), errors };
}

async function loadBlock(targets, pids, name, build, level, seconds, p, authPort) {
  await ensureSession(authPort);
  const target = targets[p];
  const latencies = [];
  const errors = {};
  const cpu0 = { api: processCpuSeconds(pids.api), auth: processCpuSeconds(pids.auth), self: process.cpuUsage() };
  const t0 = performance.now();
  const end = t0 + seconds * 1000;
  await Promise.all(
    Array.from({ length: level }, async () => {
      while (performance.now() < end) {
        try {
          const r = await send(target, build());
          if (ok(r.status)) latencies.push(r.ms);
          else errors[r.status] = (errors[r.status] ?? 0) + 1;
        } catch (error) {
          const key = error?.code ?? "erro";
          errors[key] = (errors[key] ?? 0) + 1;
        }
      }
    }),
  );
  const elapsed = (performance.now() - t0) / 1000;
  const self = process.cpuUsage(cpu0.self);
  return {
    name, level, path: p, rps: latencies.length / elapsed, latency: stats(latencies), errors,
    clientCpu: (self.user + self.system) / 1e6 / elapsed,
    apiCpu: (processCpuSeconds(pids.api) - cpu0.api) / elapsed,
    authCpu: (processCpuSeconds(pids.auth) - cpu0.auth) / elapsed,
  };
}

const LOAD_SCENARIOS = [
  ["agenda: janela de 14 dias", "read"],
  ["tarefa por id", "read"],
  ["acompanhadas: status todo/doing", "read"],
  ["criar tarefa", "write"],
  ["misto: 80% agenda, 20% criar tarefa", "mixed"],
];

// ---------------------------------------------------------------------------------------------------- um tamanho
async function runTier(n) {
  log(`=== ${n.toLocaleString("pt-BR")} entidades ===`);
  const need = n * 3200;
  const free = freeBytes(os.tmpdir());
  if (free < need * 1.3 || memAvailable() < need * 1.5) {
    throw new Error(`Sem espaco para ${n}: precisa de ~${fmtBytes(need)} (o /tmp e RAM). Livre em /tmp: ${fmtBytes(free)}; memoria disponivel: ${fmtBytes(memAvailable())}.`);
  }
  workdir = fs.mkdtempSync(path.join(os.tmpdir(), "braid-bench-"));
  const now = new Date();
  const rand = rng(n);
  try {
    log(`semeando em ${workdir} (API e Auth, ${n.toLocaleString("pt-BR")} de cada)...`);
    const seeded = seedTier(n, workdir, now);
    log(`seed pronto em ${seeded.seedSeconds.toFixed(0)} s: API ${fmtBytes(seeded.sizes.api)}, Auth ${fmtBytes(seeded.sizes.auth)}`);

    const [apiPort, authPort] = [await freePort(), await freePort()];
    const env = {
      API_PORT: String(apiPort), API_HOST: "127.0.0.1", AUTH_PORT: String(authPort), AUTH_HOST: "127.0.0.1", AUTH_INTERNAL_PORT: "", AUTH_INTERNAL_URL: "",
      API_DATABASE_PATH: seeded.files.api, AGENTS_DATABASE_PATH: seeded.files.agents, AUTH_DATABASE_PATH: seeded.files.auth,
      API_SERVICE_URL: `http://127.0.0.1:${apiPort}`,
    };
    const apiServer = startServer("API", "apps/api/dist/main.js", env);
    const authServer = startServer("Auth", "apps/auth/dist/main.js", env);
    await Promise.all([waitReady(apiServer, apiPort, "/openapi.json"), waitReady(authServer, authPort, "/health/ready")]);
    const pids = { api: apiServer.pid, auth: authServer.pid };
    await login(authPort);

    const targets = makeTargets(apiPort, authPort);
    const scenarios = buildScenarios({ n, now, rand, detail: seeded.detail });
    const result = { n, rows: seeded.rows, sizes: seeded.sizes, seedSeconds: seeded.seedSeconds, sequential: [], load: [] };

    // A ordem importa: escrever muda o que se le (tarefas apagadas, series novas que a leitura da agenda passa a gerar).
    // Por isso: leituras (sequencial e carga) primeiro, depois as escritas, e a criacao de serie por ultimo.
    const sequential = async ([name, build], kind) => {
      const r = await sequentialBlock(targets, name, build, kind, authPort);
      result.sequential.push(r);
      log(r.failed ? `  ${name}: PULADO (${r.failed})` : `  ${name}: direta p50 ${fmtMs(r.direct.p50)} ms, via Auth p50 ${fmtMs(r.auth.p50)} ms (${r.direct.n} amostras)`);
    };
    const mixed = () => (rand() < 0.8 ? scenarios.byName["agenda: janela de 14 dias"]() : scenarios.byName["criar tarefa"]());
    const loadPhase = async (names) => {
      if (!RUN_LOAD) return;
      for (const name of names) {
        const build = name.startsWith("misto") ? mixed : scenarios.byName[name];
        if (result.sequential.find((s) => s.name === name && s.failed)) continue;
        for (const level of LEVELS) {
          for (const p of PATHS) {
            const r = await loadBlock(targets, pids, name, build, level, LOAD_SECONDS, p, authPort);
            result.load.push(r);
            log(`  carga ${name} x${level} ${p}: ${r.rps.toFixed(0)} req/s, p50 ${fmtMs(r.latency?.p50)} ms, p99 ${fmtMs(r.latency?.p99)} ms${Object.keys(r.errors).length ? `, ERROS ${JSON.stringify(r.errors)}` : ""}`);
          }
        }
      }
    };
    const recurrenceWrite = scenarios.writes.filter(([name]) => name.startsWith("criar recorrencia"));
    const otherWrites = scenarios.writes.filter(([name]) => !name.startsWith("criar recorrencia"));

    for (const read of scenarios.reads) await sequential(read, "read");
    await loadPhase(LOAD_SCENARIOS.filter(([, kind]) => kind === "read").map(([name]) => name));
    for (const write of otherWrites) await sequential(write, "write");
    await loadPhase(LOAD_SCENARIOS.filter(([, kind]) => kind !== "read").map(([name]) => name));
    for (const write of recurrenceWrite) await sequential(write, "write");
    result.errorExamples = [...errorExamples.entries()].map(([status, example]) => `${status}: ${example}`);
    errorExamples.clear();
    if (result.errorExamples.length) log(`  exemplos de erro: ${result.errorExamples.join(" | ")}`);
    return result;
  } finally {
    await cleanup();
    log(`bancos do tamanho ${n.toLocaleString("pt-BR")} apagados.`);
  }
}

// ---------------------------------------------------------------------------------------------------- relatorio
function report(results, startedAt, failures) {
  const out = [];
  const w = (line = "") => out.push(line);
  const cell = (s) => (s ? `${fmtMs(s.p50)} / ${fmtMs(s.p99)}` : "-");
  w("# Custo do Auth com o banco crescendo (ambiente local)");
  w();
  w(`Gerado em ${new Date().toISOString()} (inicio ${startedAt.toISOString()}). Node ${process.version}, ${os.cpus().length} CPUs (${os.cpus()[0]?.model}), ${fmtBytes(os.totalmem())} de RAM.`);
  w();
  w("**Como foi medido.** API e Auth compilados (`dist`), sobre copias dos bancos em `/tmp` (tmpfs: sem custo de disco nas escritas, entao as escritas saem otimistas), servidores e cliente na mesma maquina, por loopback. As copias sao semeadas por tamanho e apagadas no fim. Dois caminhos para a mesma requisicao: **API direta** (headers do gateway) e **via Auth** (bearer -> Auth -> API, o caminho real). Latencias em ms: `p50 / p99`. Sem nenhuma rota de IA.");
  w();
  w(`Sequencial: ${SAMPLES} amostras por cenario e caminho (apos ${WARM} de aquecimento), alternando a ordem. Carga: ${LOAD_SECONDS} s por nivel, ciclo fechado, niveis ${LEVELS.join(", ")}.`);
  if (failures.length) {
    w();
    w("> **Tamanhos que nao rodaram:**");
    for (const f of failures) w(`> - ${f}`);
  }

  for (const r of results) {
    w();
    w(`## ${r.n.toLocaleString("pt-BR")} entidades`);
    w();
    w(`Linhas no banco da API: ${Object.entries(r.rows).map(([k, v]) => `${v.toLocaleString("pt-BR")} ${k}`).join(", ")}. Auth: ${r.n.toLocaleString("pt-BR")} usuarios e ${r.n.toLocaleString("pt-BR")} sessoes. Tamanho: API ${fmtBytes(r.sizes.api)}, Auth ${fmtBytes(r.sizes.auth)}. Seed em ${r.seedSeconds.toFixed(0)} s.`);
    w();
    w("### Uma requisicao por vez");
    w();
    w("| Cenario | Resposta | API direta (p50 / p99) | Via Auth (p50 / p99) | Custo do salto (p50) | Salto (p99) | Erros |");
    w("|---|---|---|---|---|---|---|");
    for (const s of r.sequential) {
      if (s.failed) {
        w(`| ${s.name} | - | pulado: ${s.failed.replaceAll("|", "/")} | | | | |`);
        continue;
      }
      const errs = [...Object.entries(s.errors["API direta"]).map(([k, v]) => `direta ${k}x${v}`), ...Object.entries(s.errors["via Auth"]).map(([k, v]) => `Auth ${k}x${v}`)].join(", ") || "0";
      w(`| ${s.name} | ${fmtBytes(s.bytes)} | ${cell(s.direct)} | ${cell(s.auth)} | +${fmtMs(s.auth.p50 - s.direct.p50)} ms | +${fmtMs(s.auth.p99 - s.direct.p99)} ms | ${errs} |`);
    }
    if (r.errorExamples?.length) {
      w();
      w("Exemplos de resposta de erro (a primeira de cada status):");
      for (const e of r.errorExamples) w(`- \`${e.replaceAll("`", "'")}\``);
    }
    if (r.load.length) {
      w();
      w("### Carga concorrente");
      w();
      w("`CPU` e a media de nucleos usados durante o nivel (cliente / API / Auth); cliente perto de 1,0 quer dizer que o gerador de carga saturou e o numero e piso, nao teto.");
      for (const name of [...new Set(r.load.map((l) => l.name))]) {
        w();
        w(`**${name}**`);
        w();
        w("| Conc. | Caminho | req/s | p50 | p90 | p99 | Erros | CPU cliente / API / Auth |");
        w("|---|---|---|---|---|---|---|---|");
        for (const l of r.load.filter((x) => x.name === name)) {
          const errs = Object.entries(l.errors).map(([k, v]) => `${k}x${v}`).join(", ") || "0";
          const sat = l.clientCpu > 0.9 ? " (cliente saturado)" : "";
          w(`| ${l.level} | ${l.path} | ${l.rps.toFixed(0)} | ${fmtMs(l.latency?.p50)} | ${fmtMs(l.latency?.p90)} | ${fmtMs(l.latency?.p99)} | ${errs} | ${l.clientCpu.toFixed(2)} / ${l.apiCpu.toFixed(2)} / ${l.authCpu.toFixed(2)}${sat} |`);
        }
      }
    }
  }

  if (results.length > 1) {
    w();
    w("## Como o custo do salto escala com o tamanho do banco");
    w();
    const names = results[0].sequential.filter((s) => !s.failed).map((s) => s.name);
    w(`| Cenario | ${results.map((r) => `${r.n.toLocaleString("pt-BR")}: direta / via Auth / salto (p50)`).join(" | ")} |`);
    w(`|---|${results.map(() => "---").join("|")}|`);
    for (const name of names) {
      const cols = results.map((r) => {
        const s = r.sequential.find((x) => x.name === name);
        return s && !s.failed ? `${fmtMs(s.direct.p50)} / ${fmtMs(s.auth.p50)} / +${fmtMs(s.auth.p50 - s.direct.p50)}` : "-";
      });
      w(`| ${name} | ${cols.join(" | ")} |`);
    }
    if (RUN_LOAD) {
      const level = LEVELS.includes(50) ? 50 : LEVELS[LEVELS.length - 1];
      w();
      w(`Vazao (req/s) a ${level} conexoes: API direta / via Auth.`);
      w();
      w(`| Cenario | ${results.map((r) => r.n.toLocaleString("pt-BR")).join(" | ")} |`);
      w(`|---|${results.map(() => "---").join("|")}|`);
      for (const name of [...new Set(results.flatMap((r) => r.load.map((l) => l.name)))]) {
        const cols = results.map((r) => {
          const d = r.load.find((l) => l.name === name && l.level === level && l.path === "API direta");
          const a = r.load.find((l) => l.name === name && l.level === level && l.path === "via Auth");
          return d && a ? `${d.rps.toFixed(0)} / ${a.rps.toFixed(0)}` : "-";
        });
        w(`| ${name} | ${cols.join(" | ")} |`);
      }
    }
  }
  w();
  w("## Limites");
  w();
  w("- Local, loopback, uma maquina: API, Auth e o gerador de carga disputam as mesmas CPUs. Producao tem pods separados e rede entre eles.");
  w("- Bancos em tmpfs (RAM): as escritas nao pagam fsync de disco. As leituras de tamanhos grandes tambem nao pagam leitura fria de disco, que em producao pode pagar.");
  w("- O seed roda `ANALYZE` no fim, como um banco em uso teria; sem estatisticas o planejador do SQLite pode escolher outros indices.");
  w("- Uma conta (o admin) faz todas as chamadas, dona de 40% das tarefas e dos artefatos: e o pior caso de volume por usuario, nao de varios usuarios ao mesmo tempo.");
  w("- O Auth tem N usuarios e N sessoes, mas so uma sessao e usada: o que se mede e a busca por chave primaria numa tabela grande, nao a contencao entre sessoes.");
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------------------- principal
const startedAt = new Date();
const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
const reportDir = path.join(ROOT, ".agents", "runtime", "bench");
fs.mkdirSync(reportDir, { recursive: true });
const reportPath = path.join(reportDir, `auth-cost-${stamp}.md`);
const results = [];
const failures = [];

try {
  for (const n of TIERS) {
    try {
      results.push(await runTier(n));
    } catch (error) {
      failures.push(`${n.toLocaleString("pt-BR")}: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
      log(`FALHOU ${n}: ${error instanceof Error ? error.stack : error}`);
    }
    fs.writeFileSync(reportPath, report(results, startedAt, failures));
    fs.writeFileSync(reportPath.replace(/\.md$/, ".json"), JSON.stringify({ startedAt, results, failures }, null, 2));
  }
} finally {
  await cleanup();
}
log(`Relatorio: ${reportPath}`);
process.exit(failures.length === TIERS.length ? 1 : 0);
