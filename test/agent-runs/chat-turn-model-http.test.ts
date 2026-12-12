import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { AGENT_MODEL, AGENT_PROVIDER } from "../e2e/model-mocks.mjs";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock } from "../integration/api-worker-seam";

/**
 * O modo modelo e a configuracao pelo caminho de producao do pi: o provedor `openrouter` de verdade do pi-ai resolve o
 * modelo no catalogo e conversa por HTTP (SSE) com o mock do e2e (`AGENT_SCRIPTS`), com a capability de dominio e o
 * esforco escolhido. O padrao do ambiente do worker (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`) e o modelo do mock, e e ele
 * que responde a configuracao.
 */
let seam: ApiWorkerSeam;
let stopMock: () => void;
const stores: AgentsStore[] = [];

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam.close();
  stopMock();
});

function enqueuer() {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  return store;
}

test("o turno de modelo no openrouter do pi: a ferramenta de dominio escreve e a resposta e o texto do turno", async () => {
  const user = "http-model-user";
  const store = enqueuer();
  const { run } = await store.enqueueRun({
    userId: user,
    kind: "chat-turn",
    payload: { text: "fumaca-worker-tarefa modelo", route: "model", model: { provider: AGENT_PROVIDER, model: AGENT_MODEL, effort: "high" } },
  });

  await seam.startWorker({ http: true });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  expect(done.tasks.map((task) => [task.name, task.createdByRunId])).toEqual([["Tarefa criada pelo agente (fumaca)", run.id]]);
  expect((await store.runs.get(run.id))?.result).toEqual({ text: "Pronto: criei a tarefa." });
  const log = await store.log.read(run.id);
  expect(log.find((entry) => entry.type === "answered.by")?.payload).toEqual({ provider: AGENT_PROVIDER, model: AGENT_MODEL, effort: "high" });
  // O mock devolve o uso de cada chamada (12 tokens de entrada e 8 de saida): duas idas ao modelo.
  const usage = log.filter((entry) => entry.type === "usage").map((entry) => entry.payload);
  expect(usage).toHaveLength(2);
  expect(usage[0]).toMatchObject({ provider: AGENT_PROVIDER, model: AGENT_MODEL, inputTokens: 12, outputTokens: 8 });
});

test("a configuracao e respondida pelo modelo padrao do ambiente, no esforco padrao", async () => {
  const user = "http-model-user";
  const store = enqueuer();
  const { run } = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "mude o tema sem roteiro", route: "steps" } });

  // S09 escolhe `config` pela roteadora; aqui o destino e entregue direto, como ela fara.
  await seam.startWorker({ http: true, chatTurn: { resolveDestination: () => "config" } });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  const log = await store.log.read(run.id);
  expect(log.find((entry) => entry.type === "answered.by")?.payload).toEqual({ provider: AGENT_PROVIDER, model: AGENT_MODEL, effort: "medium" });
});
