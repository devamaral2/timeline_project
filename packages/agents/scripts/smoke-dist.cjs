#!/usr/bin/env node
/**
 * Teste de fumaca do pacote construido: o vitest resolve tudo a partir do fonte e esconde o que so quebra no `node`
 * de verdade (o repositorio e CommonJS e o pi so existe em ESM). Roda dois processos separados contra o `dist`:
 *
 *   store      carrega `@repo/agents/store` com um hook que PROIBE resolver qualquer `@earendil-works/*` e usa o
 *              `agents.db` (migra, enfileira, pega o job, grava o log, le por cursor, fecha; e a migration 0001: execucao relatada, conversa e
 *              turno, log por fluxo, agendamento);
 *   assembler  carrega `@repo/agents`, monta um agente com o provedor roteirizado do pi, roda um job com chamada de
 *              ferramenta pelo worker e confere o log e o resultado no banco.
 *
 * Sem argumentos, orquestra os dois e confere que o `dist` nao tem `require` do pi. `--dist <pasta>` usa um `dist`
 * em outro lugar (o teste de integracao constroi um temporario); sem ele, usa o nome do pacote, o que prova o mapa
 * `exports`.
 */
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readdirSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");

const packageDir = resolve(__dirname, "..");
const args = process.argv.slice(2);
const distIndex = args.indexOf("--dist");
const dist = distIndex >= 0 ? resolve(args[distIndex + 1]) : undefined;
const mode = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--dist");

const load = (entry) => require(dist ? join(dist, `${entry}.js`) : entry === "store" ? "@repo/agents/store" : "@repo/agents");

async function store() {
  const { registerHooks } = require("node:module");
  const loaded = [];
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("@earendil-works/")) loaded.push(specifier);
      return nextResolve(specifier, context);
    },
  });
  const agents = load("store");
  const dir = mkdtempSync(join(tmpdir(), "agents-smoke-"));
  try {
    const database = agents.openAgentsDatabase(join(dir, "agents.sqlite"));
    const queue = new agents.AgentsStore(database);
    const { run } = await queue.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
    const [job] = await queue.jobs.claim(["agent"], 1);
    const fence = { jobId: job.id, fencingToken: job.fencingToken };
    await queue.events.append(run.id, [{ type: "routing.decision", payload: { destination: "agenda" } }], fence);
    const events = await queue.events.read(run.id, { afterSeq: 1 });
    assert.deepEqual(
      events.map((event) => [event.seq, event.type]),
      [[2, "routing.decision"]],
    );
    await queue.jobs.complete(fence, { status: "succeeded", result: "ok" });
    assert.equal((await queue.runs.get(run.id)).status, "succeeded");
    // A migration 0001: execucao relatada, conversa e turno, log por fluxo, agendamento e cancelamento rapido.
    const reported = await queue.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1", payload: { steps: 1 } });
    assert.equal((await queue.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1" })).created, false);
    assert.equal((await queue.settleRun(reported.run.id, { status: "succeeded", phase: "completed" })).settled, true);
    const { conversation } = await queue.conversations.create({ userId: "u1", title: "chat" });
    const turn = await queue.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { prompt: "oi" } });
    assert.equal(turn.job.concurrencyKey, conversation.id);
    const logged = await queue.recordRun({ userId: "u1", kind: "deploy", externalKey: "d2" });
    assert.deepEqual(await queue.runLogs.append({ userId: "u1", runId: logged.run.id, stream: "build", offset: 0, bytes: 3, text: "abc" }), {
      outcome: "appended",
      size: 3,
    });
    assert.equal((await queue.runLogs.append({ userId: "u1", runId: logged.run.id, stream: "build", offset: 0, bytes: 3, text: "abc" })).outcome, "duplicate");
    await queue.schedules.create({
      userId: "u1",
      agent: { name: "diario" },
      schedule: { mode: "repeat" },
      nextRunAt: new Date(Date.now() - 1000),
    });
    const due = await queue.schedules.claimDue({ advance: (_schedule, now) => new Date(now.getTime() + 3600_000) });
    assert.equal(due.length, 1);
    assert.equal(queue.cancelPollMs, 2000);
    assert.equal(agents.agentsCancelPollMs({ WORKER_AGENTS_CANCEL_POLL_MS: "500" }), 500);
    database.close();
    agents.openUpToDateAgentsDatabase(join(dir, "agents.sqlite")).close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(loaded, [], `o store carregou o pi: ${loaded.join(", ")}`);
  console.log("store: ok (nenhum @earendil-works/* resolvido)");
}

async function assembler() {
  const agents = load("index");
  const pi = await agents.loadPi();
  const faux = pi.ai.fauxProvider();
  const models = pi.ai.createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    pi.ai.fauxAssistantMessage([pi.ai.fauxToolCall("echo", { text: "ola" }, { id: "call-1" })], { stopReason: "toolUse" }),
    pi.ai.fauxAssistantMessage("feito"),
  ]);
  const echo = {
    name: "echo",
    label: "echo",
    description: "devolve o texto",
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    execute: async (_id, params) => ({ content: [{ type: "text", text: `eco: ${params.text}` }], details: null }),
  };
  const dir = mkdtempSync(join(tmpdir(), "agents-smoke-"));
  try {
    const database = agents.openAgentsDatabase(join(dir, "agents.sqlite"));
    const queue = new agents.AgentsStore(database);
    const { run } = await queue.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "diga ola" } });
    const worker = new agents.AgentWorker({
      store: queue,
      heartbeatMs: 0,
      handlers: {
        agent: agents.createAgentRunHandler(({ run: current }) => ({
          model: faux.getModel(),
          streamFn: models.streamSimple.bind(models),
          prompt: current.payload.prompt,
          capabilities: [{ name: "eco", tools: [echo], instruction: "Use echo." }],
        })),
      },
    });
    assert.equal(await worker.tick(), 1);
    await worker.idle();
    const done = await queue.runs.get(run.id);
    assert.equal(done.status, "succeeded", done.error ?? "");
    assert.equal(done.result.text, "feito");
    const types = (await queue.events.read(run.id)).map((event) => event.type);
    assert.ok(types.includes("tool.finished"), types.join(","));
    assert.equal((await queue.events.transcript(run.id)).length, 5);
    database.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("assembler: ok (pi carregado por import() dentro do CommonJS)");
}

function orchestrate() {
  const root = dist ?? join(packageDir, "dist");
  const offenders = readdirSync(root)
    .filter((file) => file.endsWith(".js"))
    .filter((file) => /require\(["']@earendil-works/.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(offenders, [], `require() do pi em ${offenders.join(", ")}`);
  for (const step of ["store", "assembler"]) {
    const result = spawnSync(process.execPath, [__filename, step, ...(dist ? ["--dist", dist] : [])], {
      cwd: packageDir,
      stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  console.log("smoke-dist: ok");
}

const steps = { store, assembler };
if (mode) {
  steps[mode]().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  orchestrate();
}
