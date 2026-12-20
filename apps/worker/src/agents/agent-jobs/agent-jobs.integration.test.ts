import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createAgentJobsFeature } from "./agent-jobs";

/**
 * O laco do contexto `agents` sobre o `agents.db` de verdade (arquivo temporario). O worker e quem pega e roda os jobs;
 * quem pede o cancelamento e outro processo (a API), outra conexao no mesmo arquivo.
 */

let dir: string;
let path: string;
let store: AgentsStore;
const opened: AgentsStore[] = [];
const warnings: string[] = [];
const logger = { warn: (message: string) => warnings.push(message), error: (message: string) => warnings.push(message) };

const open = (options: { leaseMs?: number; cancelPollMs?: number } = {}): AgentsStore => {
  const next = new AgentsStore(openUpToDateAgentsDatabase(path), options);
  opened.push(next);
  return next;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-agents-"));
  path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  warnings.length = 0;
  store = open();
});
afterEach(() => {
  for (const each of opened.splice(0)) each.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const until = async (check: () => Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};
const statusOf = async (runId: string) => (await store.runs.get(runId))?.status;

test("roda ate o fim o job de um tipo registrado e grava o resultado", async () => {
  const feature = createAgentJobsFeature({
    store,
    logger,
    pollMs: 10,
    handlers: { demo: async ({ run }) => ({ doubled: (run.payload as { n: number }).n * 2 }) },
  });
  const { run } = await store.enqueueRun({ userId: "u1", kind: "demo", payload: { n: 21 } });

  await feature.start();
  try {
    await until(async () => (await statusOf(run.id)) === "succeeded");
  } finally {
    await feature.stop();
  }

  expect((await store.runs.get(run.id))?.result).toEqual({ doubled: 42 });
  expect(warnings).toEqual([]);
});

test("nao pega o job de um tipo sem handler", async () => {
  const feature = createAgentJobsFeature({ store, logger, pollMs: 10, handlers: { demo: async () => "ok" } });
  const { run } = await store.enqueueRun({ userId: "u1", kind: "outro" });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await feature.stop();

  expect(await statusOf(run.id)).toBe("queued");
});

test("sem nenhum handler, o laco sobe e para sem tocar na fila", async () => {
  const feature = createAgentJobsFeature({ store, logger, pollMs: 10, handlers: {} });
  const { run } = await store.enqueueRun({ userId: "u1", kind: "demo" });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await feature.stop();

  expect(await statusOf(run.id)).toBe("queued");
});

test("o cancelamento pedido por outro processo chega na consulta do cancelamento, sem esperar o lease", async () => {
  // O lease de 60 s tem o batimento a cada 20 s: o que ve o pedido aqui e a consulta, a cada 300 ms.
  const worker = open({ leaseMs: 60_000, cancelPollMs: 300 });
  const api = open({ leaseMs: 60_000, cancelPollMs: 300 });
  let started!: () => void;
  const running = new Promise<void>((resolve) => (started = resolve));
  const feature = createAgentJobsFeature({
    store: worker,
    logger,
    pollMs: 10,
    handlers: {
      demo: ({ signal }) =>
        new Promise((_resolve, reject) => {
          started();
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    },
  });
  const { run } = await api.enqueueRun({ userId: "u1", kind: "demo" });
  await feature.start();
  try {
    await running;

    const requestedAt = Date.now();
    expect(await api.jobs.requestCancel(run.id, "u1")).toBe("requested");
    await until(async () => (await api.runs.get(run.id))?.status === "cancelled");
    const latency = Date.now() - requestedAt;

    // O worker olha o pedido a cada consulta (300 ms), nunca a cada batimento (20 s). Margem para o relogio da maquina.
    expect(latency).toBeLessThan(300 + 600);
    expect(latency).toBeGreaterThan(0);
  } finally {
    await feature.stop();
  }
});

test("parar aborta o que roda e devolve o job a fila na hora, sem gastar tentativa, para outro worker o retomar", async () => {
  let aborted = false;
  let started!: () => void;
  const running = new Promise<void>((resolve) => (started = resolve));
  const feature = createAgentJobsFeature({
    store,
    logger,
    pollMs: 10,
    handlers: {
      demo: ({ signal }) =>
        new Promise((_resolve, reject) => {
          started();
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(signal.reason);
          });
        }),
    },
  });
  const { run } = await store.enqueueRun({ userId: "u1", kind: "demo" });
  await feature.start();
  await running;

  await feature.stop();

  expect(aborted).toBe(true);
  expect(await statusOf(run.id)).toBe("queued");
  expect(await store.jobs.forRun(run.id)).toMatchObject({ status: "queued", attempts: 0, interruptions: 1 });
});
