import { DEPLOY_STALE_AFTER_MS } from "@repo/domain";
import { SqliteDeployRuns } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createSweepDeployRunsFeature } from "./sweep-deploy-runs";

/**
 * A varredura de deploy (ADR 0031) como o worker a roda: o contexto `domain` sobre o `app.db` de verdade. A API nao a
 * roda mais; aqui se prova que a execucao parada vira interrompida a partir do worker.
 */

type DeployRunSnapshot = Parameters<SqliteDeployRuns["report"]>[0]["snapshot"];

const MINUTE = 60_000;
const running = (): DeployRunSnapshot => ({
  commit: "abc", message: "m", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z", finishedAt: null, status: "running", conclusion: null,
  sessions: [{ id: "checks", title: "Verificacoes", steps: [{ id: "unit", name: "unit", state: "running", light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0 }] }],
});

let ctx: SqliteTestContext;
let runs: SqliteDeployRuns;
beforeAll(async () => {
  ctx = await createSqliteTestContext();
  runs = new SqliteDeployRuns(ctx.db);
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.stop());

const statusOf = async (taskId: string) =>
  (await ctx.query<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [taskId])).rows[0]?.status;
const until = async (check: () => Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};
const quiet = { warn: (message: string) => warnings.push(message), error() {} };
const warnings: string[] = [];

test("a execucao sem relato por 10 minutos vira interrompida, varrida pelo worker", async () => {
  const { taskId } = await runs.report({ userId: "u", runId: "r1", snapshot: running(), taskName: "Deploy r1" });
  const feature = createSweepDeployRunsFeature({
    database: ctx.database,
    logger: quiet,
    intervalMs: 10,
    clock: () => new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE),
  });

  await feature.start();
  try {
    await until(async () => (await statusOf(taskId)) === "interrupted");
  } finally {
    await feature.stop();
  }

  expect(await statusOf(taskId)).toBe("interrupted");
  expect(warnings).toEqual([]);
});

test("a execucao que relatou ha pouco continua rodando", async () => {
  const { taskId } = await runs.report({ userId: "u", runId: "r2", snapshot: running(), taskName: "Deploy r2" });
  const feature = createSweepDeployRunsFeature({ database: ctx.database, logger: quiet, intervalMs: 10 });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  await feature.stop();

  expect(await statusOf(taskId)).toBe("running");
});

test("depois de parar, nao varre mais", async () => {
  const feature = createSweepDeployRunsFeature({
    database: ctx.database,
    logger: quiet,
    intervalMs: 10,
    clock: () => new Date(Date.now() + DEPLOY_STALE_AFTER_MS + MINUTE),
  });
  await feature.start();
  await feature.stop();
  const { taskId } = await runs.report({ userId: "u", runId: "r3", snapshot: running(), taskName: "Deploy r3" });

  await new Promise((resolve) => setTimeout(resolve, 80));

  expect(await statusOf(taskId)).toBe("running");
});

test("sem intervalo, varre a cada minuto como a API varria (ADR 0031)", () => {
  const feature = createSweepDeployRunsFeature({ database: ctx.database, logger: quiet });
  expect(feature.intervalMs).toBe(60_000);
});
