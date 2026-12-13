import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { DeployRunSnapshot } from "@repo/contracts";
import { DEPLOY_INTERRUPTED_CONCLUSION, DEPLOY_LOG_RETENTION_MS, DEPLOY_STALE_AFTER_MS } from "@repo/domain";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createReportedRunsFeature } from "./reported-runs";

/**
 * A varredura das execucoes relatadas de fora (ADR 0031: o deploy do pipeline) como o worker a roda: o contexto `agents`
 * sobre o `agents.db` de verdade. A execucao `running` sem relato por 10 minutos vira interrompida (`failed` com a fase
 * `interrupted`), e o texto dos logs de 30 dias atras sai. A API nao varre mais.
 */

const MINUTE = 60_000;
const running = (): DeployRunSnapshot => ({
  commit: "abc", message: "m", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z", finishedAt: null, status: "running", conclusion: null,
  sessions: [{
    id: "checks", title: "Verificacoes",
    steps: [
      { id: "unit", name: "unit", state: "running", light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0 },
      { id: "lint", name: "lint", state: "passed", light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: "2026-12-04T13:00:20.000Z", note: null, logBytes: 0 },
      { id: "e2e", name: "e2e", state: "pending", light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0 },
    ],
  }],
});

let dir: string;
let store: AgentsStore;
const warnings: string[] = [];
const quiet = { warn: (message: string) => warnings.push(message), error() {} };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-reported-runs-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  warnings.length = 0;
  store = new AgentsStore(openUpToDateAgentsDatabase(path));
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const report = (externalKey: string, userId = "u") =>
  store.recordRun({ userId, kind: "deploy", externalKey, phase: "running", payload: running(), meta: { title: `Deploy ${externalKey}` } }).then((recorded) => recorded.run);
const reload = async (id: string) => {
  const run = await store.runs.get(id);
  if (!run) throw new Error("run not found");
  return run;
};
const until = async (check: () => Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};
const staleClock = () => new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE);

test("a execucao sem relato por 10 minutos vira interrompida (falhou, fase interrupted), varrida pelo worker", async () => {
  const run = await report("r1");
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10, clock: staleClock });

  await feature.start();
  try {
    await until(async () => (await reload(run.id)).status === "failed");
  } finally {
    await feature.stop();
  }

  const swept = await reload(run.id);
  expect(swept).toMatchObject({ status: "failed", phase: "interrupted", error: DEPLOY_INTERRUPTED_CONCLUSION });
  expect(swept.finishedAt).toEqual(run.updatedAt);
  expect(warnings).toEqual([]);
});

test("o instantaneo guardado e reescrito: o que rodava para, o que nao rodou fica, e logBytes e o que chegou do log", async () => {
  const run = await report("r1");
  await store.runLogs.append({ userId: "u", runId: run.id, stream: "unit", offset: 0, bytes: 7, text: "abc" });
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10, clock: () => new Date(Date.now() + 2 * DEPLOY_STALE_AFTER_MS) });

  await feature.start();
  try {
    await until(async () => (await reload(run.id)).status === "failed");
  } finally {
    await feature.stop();
  }

  const swept = await reload(run.id);
  const snapshot = swept.payload as DeployRunSnapshot;
  expect(snapshot.status).toBe("interrupted");
  expect(snapshot.conclusion).toBe(DEPLOY_INTERRUPTED_CONCLUSION);
  expect(snapshot.finishedAt).toBe(swept.finishedAt?.toISOString());
  expect(snapshot.sessions[0]?.steps.map((step) => [step.id, step.state, step.logBytes])).toEqual([["unit", "stopped", 7], ["lint", "passed", 0], ["e2e", "pending", 0]]);
  expect(snapshot.sessions[0]?.steps[0]?.finishedAt).toBe(snapshot.finishedAt);
});

test("a execucao que relatou ha pouco continua rodando", async () => {
  const run = await report("r2");
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10 });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await feature.stop();

  expect(await reload(run.id)).toMatchObject({ status: "running", phase: "running" });
});

test("o pedaco de log e sinal de vida: a execucao que ainda manda log nao e interrompida", async () => {
  const early = new AgentsStore(store.database, { now: () => new Date(Date.now() - 2 * DEPLOY_STALE_AFTER_MS) });
  const { run } = await early.recordRun({ userId: "u", kind: "deploy", externalKey: "r-log", payload: running() });
  await store.runLogs.append({ userId: "u", runId: run.id, stream: "unit", offset: 0, bytes: 1, text: "a" });
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10 });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await feature.stop();

  expect((await reload(run.id)).status).toBe("running");
});

test("a execucao que terminou e as de outros tipos nao sao tocadas", async () => {
  const done = await report("done");
  await store.settleRun(done.id, { status: "succeeded", phase: "completed" });
  const other = (await store.recordRun({ userId: "u", kind: "save-content", externalKey: "page" })).run;
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10, clock: staleClock });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await feature.stop();

  expect(await reload(done.id)).toMatchObject({ status: "succeeded", phase: "completed" });
  expect((await reload(other.id)).status).toBe("running");
});

test("depois de parar, nao varre mais", async () => {
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10, clock: staleClock });
  await feature.start();
  await feature.stop();
  const run = await report("r3");

  await new Promise((resolve) => setTimeout(resolve, 80));

  expect((await reload(run.id)).status).toBe("running");
});

test("30 dias depois do fim o texto do log sai e o tamanho recebido, a execucao e o instantaneo ficam", async () => {
  const run = await report("old");
  await store.runLogs.append({ userId: "u", runId: run.id, stream: "unit", offset: 0, bytes: 3, text: "abc" });
  await store.settleRun(run.id, { status: "succeeded", phase: "completed", payload: { ...running(), status: "completed" } });
  const young = await report("young");
  await store.runLogs.append({ userId: "u", runId: young.id, stream: "unit", offset: 0, bytes: 3, text: "xyz" });
  await store.settleRun(young.id, { status: "succeeded", phase: "completed", finishedAt: new Date(Date.now() + 2 * DEPLOY_LOG_RETENTION_MS) });
  const feature = createReportedRunsFeature({ store, logger: quiet, intervalMs: 10, clock: () => new Date(Date.now() + DEPLOY_LOG_RETENTION_MS + MINUTE) });

  await feature.start();
  try {
    await until(async () => (await store.runLogs.read({ runId: run.id, stream: "unit" }))?.removed === true);
  } finally {
    await feature.stop();
  }

  expect(await store.runLogs.read({ runId: run.id, stream: "unit" })).toMatchObject({ chunks: [], nextOffset: 3, removed: true });
  expect(await store.runLogs.read({ runId: young.id, stream: "unit" })).toMatchObject({ removed: false, chunks: [{ text: "xyz" }] });
  expect(await reload(run.id)).toMatchObject({ status: "succeeded", payload: { status: "completed" } });
});

test("sem intervalo, varre a cada minuto como a API varria (ADR 0031)", () => {
  const feature = createReportedRunsFeature({ store, logger: quiet });
  expect(feature.intervalMs).toBe(60_000);
});
