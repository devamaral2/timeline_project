// Painel local do pipeline: serve, so em 127.0.0.1 e so para leitura, o estado e os logs das execucoes que o
// pipeline grava em <stateDir>/logs/<sha>/ (run.json + um .log por etapa). Roda como processo proprio
// (viewer-cli.mjs), para nao segurar a trava de execucao unica do pipeline e para sobreviver ao fim dele.
//
// Contrato (o unico ponto de acesso do navegador):
//   GET /                              a pagina (viewer.html)
//   GET /api/health                    { ok, clients, viewing, running }  (viewing: a pagina pediu /api/runs ha pouco)
//   GET /api/runs                      execucoes recentes, da mais nova para a mais antiga (a pagina repete a cada 3 s: marca "alguem olhando")
//   GET /api/runs/<sha|latest>         o estado de uma execucao
//   GET /api/runs/<sha|latest>/logs/<etapa>?offset=N   uma janela do log: { offset, next, size, text }
//   GET /api/runs/<sha|latest>/stream?step=<etapa>&from=N   SSE: mensagens { tipo: state|log|reset|semlog, dados } (id = proximo offset)

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN_FILE } from "./run-state.mjs";

const PAGE = join(dirname(fileURLToPath(import.meta.url)), "viewer.html");
const SHA = /^[0-9a-f]{40}$/;
const STEP = /^[A-Za-z0-9._-]+$/;
const CHUNK = 256 * 1024;
const TAIL = 256 * 1024;
const RECENT = 30;
const VIEWING_MS = 10 * 1000;

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/**
 * A execucao que diz "rodando" mas cujo processo morreu (queda, reinicio da maquina) nao fica rodando para
 * sempre: vira "interrompida" so na resposta, sem reescrever o arquivo. As etapas ficam como estavam
 * paradas: o que rodava vira "parada" e o que esperava, "nao executada".
 */
function derive(run, isAlive) {
  if (run.status !== "running" || isAlive(run.pid)) return run;
  const groups = run.groups.map((group) => ({
    ...group,
    steps: group.steps.map((step) =>
      step.status === "running" ? { ...step, status: "stopped" } : step.status === "pending" ? { ...step, status: "skipped" } : step,
    ),
  }));
  return { ...run, status: "interrupted", groups };
}

function readRun(logsDir, sha, isAlive) {
  try {
    return derive(JSON.parse(readFileSync(join(logsDir, sha, RUN_FILE), "utf8")), isAlive);
  } catch {
    return null;
  }
}

function listRuns(logsDir, isAlive) {
  let names = [];
  try {
    names = readdirSync(logsDir);
  } catch {}
  return names
    .filter((name) => SHA.test(name))
    .map((name) => readRun(logsDir, name, isAlive))
    .filter(Boolean)
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
    .slice(0, RECENT);
}

const summary = (run) => ({
  sha: run.sha,
  message: run.message,
  status: run.status,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
});

function fileSize(file) {
  try {
    return statSync(file).size;
  } catch {
    return -1;
  }
}

/** Le bytes [from, from+CHUNK) do log. `final` false corta no ultimo fim de linha, para nao partir uma linha ao meio. */
function readChunk(file, from, { final }) {
  const size = fileSize(file);
  if (size < 0 || from >= size) return { text: "", next: from, size };
  const length = Math.min(CHUNK, size - from);
  const buffer = Buffer.alloc(length);
  // O pipeline apaga a pasta de logs ao repetir um commit: um log que some no meio da leitura vale como ainda
  // sem texto, e a proxima leitura pega o arquivo recriado.
  try {
    const fd = openSync(file, "r");
    try {
      readSync(fd, buffer, 0, length, from);
    } finally {
      closeSync(fd);
    }
  } catch {
    return { text: "", next: from, size };
  }
  let end = length;
  const atEof = from + length >= size;
  if (!(final && atEof)) {
    const cut = buffer.lastIndexOf(0x0a, length - 1);
    if (cut >= 0) end = cut + 1;
    else if (atEof) return { text: "", next: from, size }; // linha ainda incompleta: espera o resto
  }
  return { text: buffer.subarray(0, end).toString("utf8"), next: from + end, size };
}

/** `from` negativo = o final do arquivo (so os ultimos N bytes), alinhado ao inicio de uma linha. */
function resolveFrom(file, from) {
  if (from >= 0) return from;
  const size = fileSize(file);
  if (size <= 0) return 0;
  const start = Math.max(0, size + from);
  if (start === 0) return 0;
  const probe = Buffer.alloc(Math.min(CHUNK, size - start));
  try {
    const fd = openSync(file, "r");
    try {
      readSync(fd, probe, 0, probe.length, start);
    } finally {
      closeSync(fd);
    }
  } catch {
    return start;
  }
  const newline = probe.indexOf(0x0a);
  return newline >= 0 ? start + newline + 1 : start;
}

const toInt = (value, fallback) => {
  const number = Number.parseInt(value ?? "", 10);
  return Number.isFinite(number) ? number : fallback;
};

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

/**
 * @param {{ stateDir: string, port?: number, host?: string, idleMs?: number, idleTickMs?: number,
 *   pollMs?: number, viewingMs?: number, onIdle?: () => void, isAlive?: (pid: number) => boolean }} options
 *   `stateDir` e a pasta braid-pipeline (logs/ fica dentro). `idleMs` 0 desliga o encerramento por ociosidade.
 *   `viewingMs` e por quanto tempo um pedido de /api/runs conta como "alguem olhando" (/api/health).
 */
export function startViewer({
  stateDir,
  port = 0,
  host = "127.0.0.1",
  idleMs = 30 * 60 * 1000,
  idleTickMs = 15 * 1000,
  pollMs = 250,
  viewingMs = VIEWING_MS,
  onIdle,
  isAlive = pidAlive,
}) {
  const logsDir = join(stateDir, "logs");
  const page = readFileSync(PAGE);
  let clients = 0;
  let lastActivity = Date.now();
  let lastView = Number.NEGATIVE_INFINITY; // o ultimo pedido de uma pagina (/api/runs); o /api/health nao conta
  const timers = new Set();

  const latest = () => listRuns(logsDir, isAlive)[0] ?? null;
  const resolveRun = (key) => (key === "latest" ? latest() : SHA.test(key) ? readRun(logsDir, key, isAlive) : null);

  const server = createServer((request, response) => {
    lastActivity = Date.now();
    // So o endereco local: sem isso, uma pagina qualquer do navegador leria os logs por rebinding de DNS.
    const bound = server.address()?.port;
    if (request.headers.host !== `127.0.0.1:${bound}` && request.headers.host !== `localhost:${bound}`) {
      return json(response, 403, { error: "host nao permitido" });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD" });
      return response.end();
    }
    const url = new URL(request.url, `http://127.0.0.1:${bound}`);
    const path = url.pathname;

    if (path === "/" || path === "/index.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return response.end(page);
    }
    if (path === "/api/health") {
      return json(response, 200, {
        ok: true,
        clients,
        viewing: Date.now() - lastView < viewingMs,
        running: latest()?.status === "running",
      });
    }
    if (path === "/api/runs") {
      lastView = Date.now();
      return json(response, 200, listRuns(logsDir, isAlive).map(summary));
    }

    const match = path.match(/^\/api\/runs\/([^/]+)(?:\/(logs|stream)(?:\/([^/]+))?)?$/);
    if (!match) return json(response, 404, { error: "nao encontrado" });
    const [, key, kind, stepName] = match;
    const run = resolveRun(key);
    if (!run) return json(response, 404, { error: "execucao nao encontrada" });
    if (!kind) return json(response, 200, run);

    if (kind === "logs") {
      if (!stepName || !STEP.test(stepName)) return json(response, 404, { error: "etapa invalida" });
      const file = join(logsDir, run.sha, `${stepName}.log`);
      if (!existsSync(file)) return json(response, 404, { error: "log nao encontrado" });
      const offset = Math.max(0, toInt(url.searchParams.get("offset"), 0));
      const { text, next, size } = readChunk(file, offset, { final: true });
      return json(response, 200, { offset, next, size, text });
    }

    // stream (SSE)
    const step = url.searchParams.get("step");
    if (step !== null && !STEP.test(step)) return json(response, 404, { error: "etapa invalida" });
    const file = step ? join(logsDir, run.sha, `${step}.log`) : null;
    clients += 1;
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    response.write("retry: 1000\n\n");

    // Um Last-Event-ID que nao seja um offset valido (negativo, enorme) cai no `from` normal, em vez de chegar ao readSync.
    const retomado = toInt(request.headers["last-event-id"], null);
    const ultimoId = Number.isSafeInteger(retomado) && retomado >= 0 ? retomado : null;
    let cursor = ultimoId ?? resolveFrom(file ?? "", toInt(url.searchParams.get("from"), -TAIL));
    let lastState = "";
    let seenStart = null;
    let noLogSent = false;
    const send = (tipo, dados, id) => {
      response.write(`${id === undefined ? "" : `id: ${id}\n`}data: ${JSON.stringify({ tipo, dados })}\n\n`);
    };
    const tick = () => {
      lastActivity = Date.now();
      const current = readRun(logsDir, run.sha, isAlive);
      if (!current) return;
      const serialized = JSON.stringify(current);
      if (serialized !== lastState) {
        lastState = serialized;
        send("state", current);
      }
      // A mesma execucao (mesmo sha) rodou de novo: o run.json foi recriado e os logs apagados.
      const restarted = seenStart !== null && current.startedAt !== seenStart;
      seenStart = current.startedAt;
      if (!file) return;
      const entry = current.groups.flatMap((group) => group.steps).find((candidate) => candidate.name === step);
      const final = !entry || (entry.status !== "pending" && entry.status !== "running");
      const size = fileSize(file);
      if (restarted || (size >= 0 && cursor > size)) {
        // O log foi recriado: recomeca do inicio.
        cursor = 0;
        send("reset", {});
      }
      if (size < 0) {
        if (!noLogSent) send("semlog", { step });
        noLogSent = true;
        return;
      }
      noLogSent = false;
      const { text, next, size: now } = readChunk(file, cursor, { final });
      if (text) {
        send("log", { step, offset: cursor, next, size: now, text }, next);
        cursor = next;
      }
    };
    tick();
    const poll = setInterval(tick, pollMs);
    const ping = setInterval(() => response.write(": ping\n\n"), 15000);
    timers.add(poll).add(ping);
    request.on("close", () => {
      clearInterval(poll);
      clearInterval(ping);
      timers.delete(poll);
      timers.delete(ping);
      clients -= 1;
      lastActivity = Date.now();
    });
  });

  let idleTimer = null;
  const close = () =>
    new Promise((resolve) => {
      clearInterval(idleTimer);
      for (const timer of timers) clearInterval(timer);
      server.closeAllConnections();
      server.close(() => resolve());
    });

  if (idleMs > 0) {
    idleTimer = setInterval(() => {
      const active = clients > 0 || latest()?.status === "running";
      if (active) lastActivity = Date.now();
      else if (Date.now() - lastActivity >= idleMs) {
        close().then(() => onIdle?.());
      }
    }, idleTickMs);
    idleTimer.unref();
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve({ port: server.address().port, close, clients: () => clients });
    });
  });
}
