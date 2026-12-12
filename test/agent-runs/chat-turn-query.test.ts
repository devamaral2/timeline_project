import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { ProjectDto } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { AgentsStoreRequestSource, RequestReadModel } from "../../apps/api/src/api-core/requests/compat";
import { queryDestination } from "../../apps/worker/src/agents/chat-turn/destinations/query";
import { type ApiWorkerSeam, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * O turno de consulta de ponta a ponta na costura API + worker: o worker pega o `chat-turn`, o destino `query` roda o modelo
 * roteirizado com a ferramenta `query_sql` sobre o `app.db` de verdade, e o que a API entrega (o log em
 * `/api/agent-runs/:id/updates` e o `RequestDto` do modelo de leitura compativel) traz as linhas no passo e o texto da
 * resposta. Ainda nao ha rota que crie turnos (S20): a execucao e enfileirada pelo store, como a API fara.
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];
const PROJECT = "PA00000000000000000000001";
const OTHER_PROJECT = "PB00000000000000000000001";
const PERSONAL: ProjectDto = { id: PROJECT, name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };

beforeAll(async () => {
  // Lease folgado: a API e o worker dividem a thread do teste e, com a maquina carregada, o lease curto padrao vence no meio do turno.
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
  seam.appDb.database.handle.exec(`
    INSERT INTO projects (id, user_id, name, personal, glyph) VALUES
      ('${OTHER_PROJECT}', 'query-other', 'diario', 1, 'wave'),
      ('${PROJECT}', 'query-user', 'diario', 1, 'wave');
    INSERT INTO tasks (id, project_id, user_id, actor, kind, status, name, started_at) VALUES
      ('BT00000000000000000000001', '${OTHER_PROJECT}', 'query-other', 'human', 'common', 'todo', 'Segredo do outro', NULL),
      ('AT00000000000000000000001', '${PROJECT}', 'query-user', 'human', 'common', 'todo', 'Dentista', NULL),
      ('AT00000000000000000000002', '${PROJECT}', 'query-user', 'human', 'common', 'doing', 'Reuniao', NULL);
  `);
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam.close();
});

function enqueuer() {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  return store;
}

const QUERY_TURNS = { destinations: [queryDestination], resolveDestination: () => "query" };

test("o turno de consulta devolve as linhas no passo e a resposta como texto, pelo log e pela forma compativel", async () => {
  const user = "query-user";
  const store = enqueuer();
  const resolved = await createFauxModel();
  const { ai, faux } = resolved;
  faux.setResponses([
    ai.fauxAssistantMessage(
      [ai.fauxToolCall("query_sql", { sql: "SELECT name, status FROM tasks WHERE status IN ('todo','doing') ORDER BY name" }, { id: "call-1" })],
      { stopReason: "toolUse" },
    ),
    ai.fauxAssistantMessage("Voce tem 2 tarefas em aberto: Dentista e Reuniao."),
  ]);
  const { conversation } = await store.conversations.create({ userId: user, projectId: PROJECT });
  const { run } = await store.enqueueTurn(conversation.id, { userId: user, turnId: "q1", payload: { text: "o que tenho em aberto?", route: "steps" } });

  await seam.startWorker({ resolved, chatTurn: QUERY_TURNS });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  const rows = { columns: ["name", "status"], rows: [["Dentista", "todo"], ["Reuniao", "doing"]], truncated: false };

  // O log que a API entrega: o passo fecha com o resultado da consulta.
  const page = await seam.call<{ items: { type: string; data: unknown }[] }>(user, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);
  const stepFinished = page.json.items.find((item) => item.type === "step.finished");
  expect(stepFinished?.data).toEqual({ id: "query", agent: "query", label: "Consultando dados", status: "completed", result: rows });
  expect((await store.runs.get(run.id))?.result).toEqual({ text: "Voce tem 2 tarefas em aberto: Dentista e Reuniao." });

  // A forma compativel (`RequestDto`): o passo com `result` e a mensagem final, sem o que e de outro usuario.
  const model = new RequestReadModel(new AgentsStoreRequestSource(store), {
    project: async () => PERSONAL,
    createdByRun: async () => ({ tasks: [], artifacts: [] }),
    describe: async () => new Map(),
  });
  const lookup = await model.get(user, conversation.id);
  if (!lookup.found) throw new Error(`pedido nao encontrado: ${lookup.reason}`);
  expect(lookup.request.status).toBe("completed");
  expect(lookup.request.steps).toEqual([{ id: "query", agent: "query", label: "Consultando dados", status: "completed", result: rows }]);
  expect(lookup.request.message).toBe("Voce tem 2 tarefas em aberto: Dentista e Reuniao.");
  expect(JSON.stringify(lookup.request)).not.toContain("Segredo do outro");
});

test("cancelar o turno de consulta em andamento fecha o passo e a execucao como cancelados", async () => {
  const user = "query-user";
  const store = enqueuer();
  const resolved = await createFauxModel({ tokensPerSecond: 5 });
  resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Uma resposta bem comprida que demora a chegar ao fim, palavra por palavra, para dar tempo de cancelar.")]);
  const { run } = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "oi", route: "steps" } });

  await seam.startWorker({ resolved, chatTurn: QUERY_TURNS });
  await until(async () => (await store.log.read(run.id)).some((entry) => entry.type === "step.started"), 15_000, "o passo de consulta abrir");
  const cancelled = await seam.call(user, "POST", `/api/agent-runs/${run.id}/cancel`);
  expect(cancelled.status).toBeLessThan(300);
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("cancelled");
  // A API so pede o cancelamento; o worker o ve na consulta dele e e ele quem fecha o passo, um instante depois.
  await until(async () => (await store.log.read(run.id)).some((entry) => entry.type === "step.finished"), 15_000, "o passo de consulta fechar");
  const finished = (await store.log.read(run.id)).find((entry) => entry.type === "step.finished");
  expect(finished?.payload).toMatchObject({ id: "query", status: "cancelled" });
});
