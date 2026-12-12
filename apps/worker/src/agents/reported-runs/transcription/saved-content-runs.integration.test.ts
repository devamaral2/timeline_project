import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createSavedContentFeature, SAVED_CONTENT_STALE_AFTER_MS } from "./saved-content";

/**
 * A janela de queda da ordem da D11 (#354): a execucao `save-content` nasce antes do artefato, e uma queda entre os dois a
 * deixa `running` para sempre. A varredura do worker a fecha como interrompida; a que acabou de nascer, nao.
 */

const MINUTE = 60_000;
let dir: string;
let store: AgentsStore;
const quiet = { warn() {}, error() {} };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-saved-content-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  store = new AgentsStore(openUpToDateAgentsDatabase(path));
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const begin = (userId = "u") =>
  store
    .recordRun({ userId, kind: "save-content", status: "running", phase: "saving", payload: { source: "daily-reading", title: "Uma pagina" } })
    .then((recorded) => recorded.run);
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

test("a execucao save-content parada por 10 minutos (queda antes de gravar) vira interrompida", async () => {
  const run = await begin();
  const feature = createSavedContentFeature({ store, logger: quiet, intervalMs: 10, clock: () => new Date(Date.now() + SAVED_CONTENT_STALE_AFTER_MS + MINUTE) });

  await feature.start();
  try {
    await until(async () => (await reload(run.id)).status === "failed");
  } finally {
    await feature.stop();
  }

  expect(await reload(run.id)).toMatchObject({ status: "failed", phase: "interrupted", error: "The content save was interrupted" });
});

test("a execucao recem-criada e a ja fechada ficam como estao", async () => {
  const fresh = await begin();
  const done = await begin();
  await store.settleRun(done.id, { status: "succeeded", phase: "saved", result: { taskId: "t", artifactId: "a" } });
  const feature = createSavedContentFeature({ store, logger: quiet, intervalMs: 10 });

  await feature.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await feature.stop();

  expect(await reload(fresh.id)).toMatchObject({ status: "running", phase: "saving" });
  expect(await reload(done.id)).toMatchObject({ status: "succeeded", phase: "saved" });
});
