import { expect } from "@playwright/test";
import { readRun, waitForRun } from "./agent-runs-seam";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

/**
 * Fumaca do worker no e2e: a execucao nasce pela API (a mesma que a tela chama), o worker de verdade (processo a parte, subido
 * por `global-setup.ts`) a pega no `agents.db`, chama o modelo simulado por HTTP (`model-mocks.mjs`, roteiro
 * `fumaca-worker-tarefa`: uma chamada de `create_task` e a confirmacao) e a execucao termina `succeeded` com a tarefa
 * gravada no `app.db` ligada a ela.
 */
const { test } = signedInTest(__filename, { model: true });

test("a run created through the API is taken by the separate worker process, calls the HTTP-level model mock, and ends succeeded with the task it created", async ({ page }) => {
  const workerPid = Number(process.env.E2E_WORKER_PID);
  expect(workerPid).toBeGreaterThan(0);
  expect(workerPid).not.toBe(process.pid);
  expect(() => process.kill(workerPid, 0)).not.toThrow();

  const created = await page.request.post(webUrl("/api/agent-runs"), {
    data: { prompt: `fumaca-worker-tarefa ${Date.now()}` },
    headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
  });
  expect(created.status()).toBe(201);
  const runId = ((await created.json()) as { id: string }).id;

  const run = await waitForRun(runId);
  expect(run.status).toBe("succeeded");
  // O job foi pego pelo worker (claim de verdade: tentativa e fencing token) e a execucao carrega o que ele gravou.
  const stored = await readRun(runId);
  expect(stored.job).toMatchObject({ status: "succeeded", attempts: 1, fencingToken: 1 });

  const detail = await page.request.get(webUrl(`/api/agent-runs/${runId}`));
  const body = (await detail.json()) as { status: string; tasks: { name: string; createdByRunId: string | null }[] };
  expect(body.status).toBe("succeeded");
  expect(body.tasks.map((task) => [task.name, task.createdByRunId])).toEqual([["Tarefa criada pelo agente (fumaca)", runId]]);

  // O texto final do modelo simulado chega ao log que o cliente le.
  const updates = await page.request.get(webUrl(`/api/agent-runs/${runId}/updates?after=0&limit=500`));
  const page1 = (await updates.json()) as { items: { type: string; data: unknown }[]; finished: boolean };
  expect(page1.finished).toBe(true);
  expect(JSON.stringify(page1.items)).toContain("Pronto: criei a tarefa.");
});
