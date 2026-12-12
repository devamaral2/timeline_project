import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { echoDestination, resolveEcho } from "../../apps/worker/src/agents/chat-turn/testing";
import { type ApiWorkerSeam, type DetailDto, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * O turno de conversa (`chat-turn`) de ponta a ponta na costura API + worker: a execucao entra no `agents.db`, o worker
 * a pega pelo handler que `createAgentsContext` registra, o destino escreve as atualizacoes e a API as entrega.
 * Ainda nao ha rota que crie turnos (S20): a execucao e enfileirada pelo store, como a API fara.
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];

beforeAll(async () => {
  seam = await startApiWorkerSeam();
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

test("o worker pega o chat-turn, o destino echo escreve as atualizacoes e a API entrega a execucao concluida", async () => {
  const user = "chat-user-1";
  const store = enqueuer();
  const { conversation } = await store.conversations.create({ userId: user });
  const first = await store.enqueueTurn(conversation.id, { userId: user, turnId: "t1", payload: { text: "oi", route: "steps" } });
  const second = await store.enqueueTurn(conversation.id, { userId: user, turnId: "t2", payload: { text: "e agora?", route: "steps" } });
  expect(first.run.kind).toBe("chat-turn");

  await seam.startWorker({ resolved: await createFauxModel(), chatTurn: { destinations: [echoDestination], resolveDestination: resolveEcho } });
  const done = await seam.finished(user, second.run.id);
  const firstDone = await seam.finished(user, first.run.id);

  expect(firstDone.status).toBe("succeeded");
  expect(done.status).toBe("succeeded");

  const stream = await seam.readStream(user, second.run.id);
  expect(stream.frames.map((frame) => frame.update.type)).toEqual(["run.queued", "step.started", "progress", "step.finished", "run.finished"]);
  expect(stream.frames.find((frame) => frame.update.type === "progress")?.update.data).toEqual({ text: "echoing" });
  expect(stream.frames.at(-1)?.update.data).toMatchObject({ status: "succeeded" });

  // O resultado do turno e o texto do destino, e o segundo turno viu a troca do primeiro.
  const run = await store.runs.get(second.run.id);
  expect(run?.result).toEqual({ text: "echo[2]: e agora?" });
  expect((await seam.call<DetailDto>(user, "GET", `/api/agent-runs/${second.run.id}`)).json).toMatchObject({ id: second.run.id, status: "succeeded" });
});

test("a pagina de atualizacoes por cursor devolve o mesmo log do turno", async () => {
  const user = "chat-user-2";
  const store = enqueuer();
  const { run } = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  await seam.startWorker({ resolved: await createFauxModel(), chatTurn: { destinations: [echoDestination], resolveDestination: resolveEcho } });
  await seam.finished(user, run.id);

  const page = await seam.call<{ items: { seq: number; type: string }[]; finished: boolean }>(user, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);

  expect(page.json.items.map((item) => item.type)).toEqual(["run.queued", "step.started", "progress", "step.finished", "run.finished"]);
  expect(page.json.finished).toBe(true);
});

test("o registro de producao pega o chat-turn e falha cada rota ainda sem dono, sem nova tentativa", async () => {
  const user = "chat-user-3";
  const store = enqueuer();
  const steps = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  await seam.startWorker({ resolved: await createFauxModel() });

  const detail = await seam.finished(user, steps.run.id);

  expect(detail.status).toBe("failed");
  expect((await store.runs.get(steps.run.id))?.error).toMatch(/destination "agent" is not implemented yet/);
  expect((await store.jobs.forRun(steps.run.id))?.attempts).toBe(1);
});
