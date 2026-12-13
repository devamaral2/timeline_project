import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createAgentsContext } from "..";

/**
 * O agente geral inteiro no worker: o job `general-agent` roda o agente com a capability de dominio, o modelo roteirizado
 * do pi responde e a tarefa que ele cria aparece em `app.db` com a execucao que a criou.
 */
let app: SqliteTestContext;
let dir: string;
let store: AgentsStore;
const stores: AgentsStore[] = [];
const warnings: string[] = [];
const logger = { warn: (message: string) => warnings.push(message), error: (message: string) => warnings.push(message) };

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  dir = mkdtempSync(join(tmpdir(), "worker-general-agent-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  store = new AgentsStore(openUpToDateAgentsDatabase(path));
  stores.push(store);
  warnings.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const each of stores.splice(0)) each.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const until = async (check: () => Promise<boolean>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};

const finished = async (runId: string) => {
  await until(async () => ["succeeded", "failed", "cancelled"].includes((await store.runs.get(runId))?.status ?? ""));
  const run = await store.runs.get(runId);
  if (!run) throw new Error("run sumiu");
  return run;
};

async function host(options: Parameters<typeof createAgentsContext>[0]["agent"], run: () => Promise<void>) {
  const context = createAgentsContext({ store, appDatabase: app.database, logger, pollMs: 10, agent: options });
  for (const feature of context.features) await feature.start();
  try {
    await run();
  } finally {
    for (const feature of [...context.features].reverse()) await feature.stop();
  }
}

test("o agente geral cria a tarefa em app.db com a execucao que a criou e responde", async () => {
  const { faux, model, streamFn, ai } = await createFauxModel();
  faux.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Marcar o dentista" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Criei a tarefa."),
  ]);
  const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: { prompt: "marque o dentista" } });

  await host(
    { provider: "teste", model: "faux", resolveModel: async () => ({ model, streamFn }) },
    async () => {
      const done = await finished(run.id);
      expect(done.status).toBe("succeeded");
      expect(done.result).toMatchObject({ text: "Criei a tarefa." });
    },
  );

  const tasks = await app.query<{ name: string; created_by_run_id: string; user_id: string }>(
    "SELECT name, created_by_run_id, user_id FROM tasks",
  );
  expect(tasks.rows).toEqual([{ name: "Marcar o dentista", created_by_run_id: run.id, user_id: "u1" }]);
});

test("a execucao ligada a um projeto cria o que o agente pede dentro dele", async () => {
  const { insertProject } = await import("@repo/domain/persistence");
  await app.db.transaction((tx) => insertProject(tx, { id: "p1", userId: "u1", name: "Casa", personal: false }));
  const { faux, model, streamFn, ai } = await createFauxModel();
  faux.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall("create_artifact", { name: "Plano", body: "# pintar" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Guardei."),
  ]);
  const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", projectId: "p1", payload: { prompt: "guarde o plano" } });

  await host({ provider: "teste", model: "faux", resolveModel: async () => ({ model, streamFn }) }, async () => {
    expect((await finished(run.id)).status).toBe("succeeded");
  });

  const artifacts = await app.query<{ project_id: string; created_by_run_id: string }>("SELECT project_id, created_by_run_id FROM artifacts WHERE user_id = 'u1'");
  expect(artifacts.rows).toEqual([{ project_id: "p1", created_by_run_id: run.id }]);
});

test("sem provedor nem modelo no ambiente, o worker segue de pe e recusa a execucao dizendo o que falta", async () => {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: { prompt: "oi" } });
  const other = await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: { prompt: "oi de novo" } });

  await host({}, async () => {
    const failed = await finished(run.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatch(/AGENT_LLM_PROVIDER/);
    expect(failed.error).toMatch(/AGENT_LLM_MODEL/);
    // Uma recusa sem volta: nao ha nova tentativa, e o laco segue com os jobs seguintes.
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect((await finished(other.run.id)).status).toBe("failed");
  });
  expect(await app.query("SELECT 1 FROM tasks")).toMatchObject({ rowCount: 0 });
});

test("um modelo sem credencial no ambiente tambem e recusado com a razao", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "");
  const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: { prompt: "oi" } });

  await host({ provider: "openrouter", model: "nao/existe" }, async () => {
    const failed = await finished(run.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatch(/not in the catalog/);
  });
});

test("um pedido sem texto falha sem rodar o modelo", async () => {
  const { faux, model, streamFn } = await createFauxModel();
  const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: {} });

  await host({ provider: "teste", model: "faux", resolveModel: async () => ({ model, streamFn }) }, async () => {
    const failed = await finished(run.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatch(/prompt/);
  });
  expect(faux.state.callCount).toBe(0);
});
