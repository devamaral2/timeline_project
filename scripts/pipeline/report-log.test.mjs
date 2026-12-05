// O log da etapa no relator do deploy (report.mjs, ticket #253) contra uma API falsa que guarda o log como a de
// verdade (anexa so no deslocamento certo, ignora o repetido, 409 com o tamanho no buraco, e so aceita o instantaneo
// final com o log inteiro). Nenhum teste toca a rede nem o 1Password.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDeployReporter, snapshotOf } from "./report.mjs";
import { createRunState } from "./run-state.mjs";

const SHA = "b".repeat(40);
const KEY = "bdk_PLANTED-secret_key0123456789";
const FAST = { initialMs: 5, maxMs: 15 };
const GROUPS = [
  { id: "gate", title: "Verificações", steps: [{ name: "unit" }, { name: "lint" }] },
  { id: "publish", title: "Publicação e deploy", steps: [{ name: "deploy" }, { name: "apk-drive", soft: true }] },
];

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "braid-report-log-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const file = (dir, name) => join(dir, `${name}.log`);

/**
 * A API falsa. `logs` guarda, por etapa, os bytes do arquivo que ela ja tem e os pedaços como chegaram. `plan(request, n)`
 * pode responder antes da regra normal (devolve `true` quando respondeu).
 */
async function fakeApi({ plan = () => false } = {}) {
  const requests = [];
  const logs = new Map();
  const snapshots = [];
  const sockets = new Set();
  const answer = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const record = { method: req.method, url: req.url, raw, body: raw ? JSON.parse(raw) : null };
      requests.push(record);
      if (plan(record, requests.length, res)) return;
      const log = /\/steps\/([^/]+)\/log$/.exec(req.url);
      if (log) {
        // Como a API de verdade: o log de uma execucao que nenhum instantaneo registrou ainda e 404.
        if (snapshots.length === 0) return answer(res, 404, { error: "execucao desconhecida" });
        const step = decodeURIComponent(log[1]);
        const entry = logs.get(step) ?? { size: 0, chunks: [] };
        logs.set(step, entry);
        const { offset, bytes, text } = record.body;
        if (offset > entry.size) return answer(res, 409, { error: "buraco", size: entry.size });
        if (offset === entry.size) {
          entry.size += bytes;
          entry.chunks.push({ offset, bytes, text });
        }
        return answer(res, 200, { size: entry.size });
      }
      const body = record.body;
      if (body.status !== "running") {
        const missing = body.sessions.flatMap((session) => session.steps).filter((step) => step.logBytes > (logs.get(step.id)?.size ?? 0));
        if (missing.length) return answer(res, 409, { error: "log incompleto" });
      }
      snapshots.push(body);
      return answer(res, 200, { taskId: "task-1", created: snapshots.length === 1 });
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
    snapshots,
    logRequests: (step) => requests.filter((request) => request.url.endsWith(`/steps/${step}/log`)),
    textOf: (step) => (logs.get(step)?.chunks ?? []).map((chunk) => chunk.text).join(""),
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

function setup(api, dir, overrides = {}) {
  const warnings = [];
  const reporter = createDeployReporter({
    target: { url: api.url, key: KEY },
    runId: "run-1",
    trigger: "manual",
    warn: (message) => warnings.push(message),
    heartbeatMs: 60_000,
    backoff: FAST,
    logDir: dir,
    logMs: 15,
    ...overrides,
  });
  const run = createRunState({ dir, sha: SHA, message: "feat: algo", groups: GROUPS, onChange: reporter.observe });
  return { reporter, run, warnings };
}

const finishAll = (run, status = "passed") => {
  run.finish(status, "fim");
};

test("o log de uma etapa que roda sobe em pedaços cortados na linha, e a linha pela metade espera", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "primeira\nsegunda\nterce");

    await waitFor(() => api.textOf("unit") === "primeira\nsegunda\n");
    assert.deepEqual(api.logs.get("unit").chunks.map((chunk) => [chunk.offset, chunk.bytes]), [[0, 17]]);

    appendFileSync(file(dir, "unit"), "ira\n");
    await waitFor(() => api.textOf("unit") === "primeira\nsegunda\nterceira\n");
    assert.equal(api.logs.get("unit").size, 26);

    run.stepFinished("unit", { ok: true });
    finishAll(run);
    await reporter.drain();
  } finally {
    await api.close();
    done();
  }
});

test("ao fim da etapa o resto sem quebra de linha sobe antes do instantâneo final, que declara o tamanho do arquivo", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "linha\nrodape sem quebra");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), "linha\nrodape sem quebra");
    const last = api.snapshots.at(-1);
    assert.equal(last.status, "completed");
    const unit = last.sessions[0].steps[0];
    assert.equal(unit.logBytes, statSync(file(dir, "unit")).size);
    assert.equal(last.sessions[0].steps[1].logBytes, 0);
    // A API falsa só aceita o final com o log inteiro: se ele saísse antes, haveria um 409 na fila.
    const finalIndex = api.requests.findIndex((request) => request.body?.status === "completed");
    const lastLog = api.requests.findLastIndex((request) => request.url.endsWith("/log"));
    assert.ok(lastLog < finalIndex, "o log inteiro sobe antes do instantâneo final");
    assert.equal(api.requests.filter((request) => request.body?.status === "completed").length, 1);
  } finally {
    await api.close();
    done();
  }
});

test("o instantâneo em andamento declara o tamanho do arquivo da etapa que roda", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    writeFileSync(file(dir, "unit"), "12345\n");
    run.stepStarted("unit");

    await waitFor(() => api.snapshots.some((snapshot) => snapshot.sessions[0].steps[0].logBytes === 6));

    run.stepFinished("unit", { ok: true });
    finishAll(run);
    await reporter.drain();
  } finally {
    await api.close();
    done();
  }
});

test("etapas paralelas sobem cada uma pelo próprio log, e a etapa sem arquivo não envia nada", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    run.stepStarted("lint");
    writeFileSync(file(dir, "unit"), "u1\n");
    writeFileSync(file(dir, "lint"), "l1\nl2\n");
    run.stepSkipped("apk-drive", "nada novo");

    await waitFor(() => api.textOf("unit") === "u1\n" && api.textOf("lint") === "l1\nl2\n");
    run.stepFinished("unit", { ok: true });
    run.stepFinished("lint", { ok: true });
    finishAll(run);
    await reporter.drain();

    assert.equal(api.logRequests("apk-drive").length, 0);
    assert.equal(api.logRequests("deploy").length, 0);
  } finally {
    await api.close();
    done();
  }
});

test("a chave de dispositivo, o Bearer e o valor de segredo carregado saem como *** e o deslocamento segue contando o arquivo", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir, {
      target: { url: api.url, key: KEY, secrets: ["valor-do-segredo-carregado"] },
    });
    run.stepStarted("unit");
    const lines = [`chave ${KEY}\n`, "Authorization: Bearer abc.DEF-123_456~x\n", "senha valor-do-segredo-carregado ok\n", "normal\n"];
    writeFileSync(file(dir, "unit"), lines.join(""));
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    const text = api.textOf("unit");
    assert.equal(text, "chave ***\nAuthorization: ***\nsenha *** ok\nnormal\n");
    for (const secret of [KEY, "abc.DEF-123_456~x", "valor-do-segredo-carregado"]) {
      assert.ok(!api.requests.some((request) => request.raw.includes(secret)), `${secret} nao pode sair`);
    }
    assert.equal(api.logs.get("unit").size, Buffer.byteLength(lines.join("")));
    assert.equal(api.snapshots.at(-1).sessions[0].steps[0].logBytes, Buffer.byteLength(lines.join("")));
  } finally {
    await api.close();
    done();
  }
});

test("a API que cai no meio só atrasa: o mesmo pedaço é reenviado do deslocamento confirmado, sem duplicar", async () => {
  const { dir, done } = scratch();
  let failures = 0;
  const api = await fakeApi({
    plan: (request, _n, res) => {
      if (request.url.endsWith("/log") && failures < 3) {
        failures++;
        res.writeHead(503).end("{}");
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "a\nb\n");
    await waitFor(() => failures === 3 && api.textOf("unit") === "a\nb\n");
    appendFileSync(file(dir, "unit"), "c\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), "a\nb\nc\n");
    assert.deepEqual(api.logs.get("unit").chunks.map((chunk) => chunk.offset), [0, 4]);
    // Os três reenvios foram do mesmo pedaço, do mesmo deslocamento.
    assert.deepEqual(api.logRequests("unit").slice(0, 4).map((request) => request.body.offset), [0, 0, 0, 0]);
  } finally {
    await api.close();
    done();
  }
});

test("409 com buraco faz reenviar a partir do tamanho que a API informa", async () => {
  const { dir, done } = scratch();
  let lost = false;
  const api = await fakeApi({
    plan: (request) => {
      // A API "perde" o que tinha depois do primeiro pedaço e volta a dizer que so tem 4 bytes.
      if (request.url.endsWith("/log") && request.body.offset === 8 && !lost) {
        lost = true;
        api.logs.get("unit").size = 4;
        api.logs.get("unit").chunks = api.logs.get("unit").chunks.filter((chunk) => chunk.offset === 0);
      }
      return false;
    },
  });
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "aaa\n");
    await waitFor(() => api.logs.get("unit")?.size === 4);
    appendFileSync(file(dir, "unit"), "bbb\n");
    await waitFor(() => api.logs.get("unit")?.size === 8);
    appendFileSync(file(dir, "unit"), "ccc\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(lost, true);
    assert.equal(api.textOf("unit"), "aaa\nbbb\nccc\n");
    assert.equal(api.logs.get("unit").size, 12);
  } finally {
    await api.close();
    done();
  }
});

test("o instantâneo final recusado com 409 (log incompleto) é repetido e entra quando o log chega", async () => {
  const { dir, done } = scratch();
  let early = 0;
  const api = await fakeApi({
    plan: (request, _n, res) => {
      if (request.body?.status === "completed" && early < 2) {
        early++;
        res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "log incompleto" }));
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "x\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(early, 2);
    assert.equal(api.snapshots.at(-1).status, "completed");
  } finally {
    await api.close();
    done();
  }
});

test("bytes ESC não estouram o teto do pedaço: cada pedaço tem no máximo 64 KiB de texto e o arquivo sobe inteiro", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    const content = "\u001b".repeat(200 * 1024);
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), content);
    assert.equal(api.logs.get("unit").size, content.length);
    for (const request of api.logRequests("unit")) {
      assert.ok(Buffer.byteLength(request.body.text) <= 64 * 1024);
      assert.ok(request.raw.length <= 512 * 1024, "cabe no teto de corpo do gateway");
    }
  } finally {
    await api.close();
    done();
  }
});

test("bytes inválidos em UTF-8 viram U+FFFD sem estourar o teto, e o deslocamento ainda conta os bytes do arquivo", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), Buffer.alloc(100 * 1024, 0xff));
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.logs.get("unit").size, 100 * 1024);
    assert.equal(api.textOf("unit"), "�".repeat(100 * 1024));
    for (const request of api.logRequests("unit")) assert.ok(Buffer.byteLength(request.body.text) <= 64 * 1024);
  } finally {
    await api.close();
    done();
  }
});

test("acento e emoji não são cortados no meio quando a linha é maior que a janela, e o NUL é tirado do texto", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir, { logWindowBytes: 61 });
    run.stepStarted("unit");
    const content = `${"ação ✓ 🚀 ".repeat(40)}\n\u0000fim\n`;
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), content.replace("\u0000", ""));
    assert.equal(api.logs.get("unit").size, Buffer.byteLength(content));
    assert.ok(!api.textOf("unit").includes("�"));
    assert.ok(api.logRequests("unit").length > 1);
  } finally {
    await api.close();
    done();
  }
});

test("uma linha sem espaço maior que a janela não parte acento nem emoji, mesmo com a janela desalinhada", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir, { logWindowBytes: 61 });
    run.stepStarted("unit");
    const content = `x${"ação✓🚀".repeat(60)}\nfim\n`;
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), content);
    assert.equal(api.logs.get("unit").size, Buffer.byteLength(content));
    assert.ok(api.logRequests("unit").length > 2);
    for (const request of api.logRequests("unit")) assert.ok(!request.body.text.includes("�"));
  } finally {
    await api.close();
    done();
  }
});

test("um segredo carregado na borda da janela de uma linha longa nunca sai, nem pela metade", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const secret = "valor-do-segredo-carregado";
    const { reporter, run } = setup(api, dir, {
      logWindowBytes: 64,
      target: { url: api.url, key: KEY, secrets: [secret] },
    });
    run.stepStarted("unit");
    // A janela de 64 bytes termina no meio do segredo (40 + 1 + 23).
    const content = `${"a".repeat(40)} ${secret} ${"b".repeat(40)}\n`;
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), `${"a".repeat(40)} *** ${"b".repeat(40)}\n`);
    assert.ok(api.logRequests("unit").length > 1);
    for (const piece of [secret, "valor-do", "segredo", "carregado"]) {
      assert.ok(!api.requests.some((request) => request.raw.includes(piece)), `${piece} nao pode sair`);
    }
  } finally {
    await api.close();
    done();
  }
});

test("uma credencial no corte forcado de uma linha longa sem espaco nunca sai, nem pela metade", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const secret = "valor-do-segredo-carregado";
    const { reporter, run } = setup(api, dir, {
      logWindowBytes: 64,
      target: { url: api.url, key: KEY, secrets: [secret] },
    });
    run.stepStarted("unit");
    // Nenhum espaco: a janela de 64 bytes cairia no meio da chave (50 + 33) e, depois, no meio do segredo.
    const content = `${"a".repeat(50)}${KEY}${"b".repeat(40)}${secret}${"c".repeat(70)}\n`;
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), `${"a".repeat(50)}***${"b".repeat(40)}***${"c".repeat(70)}\n`);
    assert.ok(api.logRequests("unit").length > 1);
    assert.equal(api.logs.get("unit").size, Buffer.byteLength(content));
    for (const piece of [KEY, "PLANTED", "secret_key", "valor-do", "segredo", "carregado"]) {
      assert.ok(!api.requests.some((request) => request.raw.includes(piece)), `${piece} nao pode sair`);
    }
  } finally {
    await api.close();
    done();
  }
});

test("o esquema Bearer e o token nao se separam entre dois pedacos", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir, { logWindowBytes: 48 });
    run.stepStarted("unit");
    // A janela de 48 bytes termina logo depois de "Bearer " (40 + 1 + 6 + 1): o token ficaria so no pedaco seguinte.
    const content = `${"x".repeat(40)} Bearer abc.DEF-123_456~xyz fim\n`;
    writeFileSync(file(dir, "unit"), content);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.textOf("unit"), `${"x".repeat(40)} *** fim\n`);
    assert.ok(!api.requests.some((request) => request.raw.includes("abc.DEF-123_456~xyz")));
  } finally {
    await api.close();
    done();
  }
});

test("o arquivo de log que nao abre nem le e erro de E/S, nao linha incompleta: recua, para o log da etapa com aviso e declara so o confirmado", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run, warnings } = setup(api, dir, { retryWindowMs: 120 });
    run.stepStarted("unit");
    // Um diretorio no lugar do arquivo: `stat` acha bytes, mas `read` falha (EISDIR) e continua falhando.
    mkdirSync(file(dir, "unit"));
    run.stepStarted("lint");
    writeFileSync(file(dir, "lint"), "ok\n");
    run.stepFinished("lint", { ok: true });
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    const started = Date.now();
    await reporter.drain();

    assert.ok(Date.now() - started < 3000);
    assert.equal(api.logRequests("unit").length, 0);
    assert.equal(api.textOf("lint"), "ok\n");
    assert.ok(warnings.some((message) => /unit/.test(message) && /ler/.test(message)));
    const last = api.snapshots.at(-1);
    assert.equal(last.status, "completed");
    assert.equal(last.sessions[0].steps[0].logBytes, 0);
    assert.equal(last.sessions[0].steps[1].logBytes, 3);
  } finally {
    await api.close();
    done();
  }
});

test("a execucao e registrada antes de qualquer log: o primeiro relato que falha nao deixa so o final para tras", async () => {
  const { dir, done } = scratch();
  let failures = 0;
  const api = await fakeApi({
    plan: (_request, _n, res) => {
      if (failures < 2) {
        failures++;
        res.writeHead(503, { "content-type": "application/json" }).end("{}");
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run } = setup(api, dir, { retryWindowMs: 60_000 });
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "oi\nmais\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(failures, 2);
    assert.equal(api.snapshots[0].status, "running");
    assert.equal(api.snapshots.at(-1).status, "completed");
    assert.equal(api.textOf("unit"), "oi\nmais\n");
    assert.equal(api.snapshots.at(-1).sessions[0].steps[0].logBytes, 8);
    // Nenhum log foi tentado antes de a API registrar a execucao.
    const firstAccepted = api.requests.findIndex((request, index) => index >= 2 && !request.url.endsWith("/log"));
    assert.ok(api.requests.slice(0, firstAccepted).every((request) => !request.url.endsWith("/log")));
  } finally {
    await api.close();
    done();
  }
});

test("um 400 descarta o log da etapa com aviso e o instantâneo final declara só o que chegou", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi({
    plan: (request, _n, res) => {
      if (request.url.endsWith("/steps/unit/log") && request.body.offset >= 4) {
        res.writeHead(400, { "content-type": "application/json" }).end("{}");
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run, warnings } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "ok1\n");
    await waitFor(() => api.logs.get("unit")?.size === 4);
    appendFileSync(file(dir, "unit"), "ruim\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.snapshots.at(-1).status, "completed");
    assert.equal(api.snapshots.at(-1).sessions[0].steps[0].logBytes, 4);
    assert.ok(warnings.some((message) => /log da etapa unit/.test(message)));
  } finally {
    await api.close();
    done();
  }
});

test("um 410 no log (execução interrompida pela API) desliga o relator: nem o log nem o instantâneo repetem", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi({
    plan: (request, _n, res) => {
      if (request.url.endsWith("/log")) {
        res.writeHead(410, { "content-type": "application/json" }).end("{}");
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run, warnings } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "oi\n");
    await waitFor(() => warnings.length > 0);
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.logRequests("unit").length, 1);
    assert.ok(warnings.some((message) => /interrompid/.test(message)));
    const total = api.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(api.requests.length, total);
  } finally {
    await api.close();
    done();
  }
});

test("a API que ainda não conhece a execução (404) faz o log esperar e subir depois", async () => {
  const { dir, done } = scratch();
  let refused = 0;
  const api = await fakeApi({
    plan: (request, _n, res) => {
      if (request.url.endsWith("/log") && refused < 2) {
        refused++;
        res.writeHead(404, { "content-type": "application/json" }).end("{}");
        return true;
      }
      return false;
    },
  });
  try {
    const { reporter, run } = setup(api, dir);
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "oi\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(refused, 2);
    assert.equal(api.textOf("unit"), "oi\n");
  } finally {
    await api.close();
    done();
  }
});

test("sem pasta de logs o relator não lê arquivo nenhum e declara zero", async () => {
  const { dir, done } = scratch();
  const api = await fakeApi();
  try {
    const { reporter, run } = setup(api, dir, { logDir: null });
    run.stepStarted("unit");
    writeFileSync(file(dir, "unit"), "oi\n");
    run.stepFinished("unit", { ok: true });
    finishAll(run);

    await reporter.drain();

    assert.equal(api.requests.filter((request) => request.url.endsWith("/log")).length, 0);
    assert.equal(api.snapshots.at(-1).sessions[0].steps[0].logBytes, 0);
  } finally {
    await api.close();
    done();
  }
});

test("`snapshotOf` aceita o tamanho do log de cada etapa e por padrão declara zero", () => {
  const { dir, done } = scratch();
  try {
    const run = createRunState({ dir, sha: SHA, groups: GROUPS });
    const withSizes = snapshotOf(run.state, { trigger: "manual", logBytes: (name) => (name === "lint" ? 7 : 0) });
    assert.deepEqual(withSizes.sessions[0].steps.map((step) => step.logBytes), [0, 7]);
    assert.equal(snapshotOf(run.state, { trigger: "manual" }).sessions[0].steps[1].logBytes, 0);
  } finally {
    done();
  }
});
