import { frameContent } from "@repo/runtime/content-frame";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { systemSeenBy } from "@repo/agents/testing";
import type { ModelProvider, ProjectDto } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { AgentsStoreRequestSource, RequestReadModel } from "../../apps/api/src/api-core/requests/compat";
import { createFauxProvider } from "../../apps/worker/src/agents/chat-turn/model/faux-providers";
import { type ApiWorkerSeam, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * O modo modelo de ponta a ponta na costura API + worker: o worker pega o `chat-turn` de rota `model` com a escolha do
 * usuario (`{provider, model, effort}`), roda o turno no pi com o provedor roteirizado e a capability de dominio sobre o
 * `app.db` de verdade, e o que a API entrega (o log em `/api/agent-runs/:id/updates` e o `RequestDto` do modelo de leitura
 * compativel) traz quem respondeu e o rastro (provedor, modelo, chamadas, tokens). Ainda nao ha rota que crie turnos
 * (S20): a execucao e enfileirada pelo store, como a API fara. Os destinos sao os de producao (`DEFAULT_DESTINATIONS`).
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];
const PROJECT = "PM00000000000000000000001";
const PERSONAL: ProjectDto = { id: PROJECT, name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };

beforeAll(async () => {
  // Lease folgado: a API e o worker dividem a thread do teste e, com a maquina carregada, o lease curto padrao vence no meio do turno.
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
  seam.appDb.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', 'model-user', 'diario', 1, 'wave');`);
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

const readModel = (store: AgentsStore) =>
  new RequestReadModel(new AgentsStoreRequestSource(store), {
    project: async () => PERSONAL,
    createdByRun: async () => ({ tasks: [], artifacts: [] }),
    describe: async () => new Map(),
  });

/** O modelo roteirizado no formato que a costura espera (`createFauxModel`), com o id de provedor pedido. */
async function fauxFor(provider: ModelProvider) {
  const { ai, faux, resolved } = await createFauxProvider(provider);
  return { ai, faux, model: resolved.model, streamFn: resolved.streamFn };
}

const PROVIDER_NAMES = { anthropic: "Anthropic", openai: "OpenAI", openrouter: "OpenRouter" } as const;

for (const provider of ["anthropic", "openai", "openrouter"] as const) {
  test(`${provider}: o turno de modelo responde, a ferramenta de dominio escreve e a API entrega responsavel e rastro`, async () => {
    const user = "model-user";
    const store = enqueuer();
    const resolved = await fauxFor(provider);
    const { ai, faux } = resolved;
    let seen: { text: string; tools: string[] } | undefined;
    faux.setResponses([
      (context) => {
        seen = systemSeenBy(context);
        return ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: `Tarefa do ${provider}` }, { id: "call-1" })], { stopReason: "toolUse" });
      },
      ai.fauxAssistantMessage(`Criei a tarefa do ${provider}.`),
    ]);
    const { conversation } = await store.conversations.create({ userId: user, projectId: PROJECT, title: "Ja tem nome" });
    const { run } = await store.enqueueTurn(conversation.id, {
      userId: user,
      turnId: `m-${provider}`,
      payload: { text: "crie uma tarefa", route: "model", model: { provider, model: "faux-model", effort: "high" } },
    });

    await seam.startWorker({ resolved });
    const done = await seam.finished(user, run.id);

    expect(done.status).toBe("succeeded");
    expect(seen?.tools).toContain("create_task");
    expect(done.tasks).toMatchObject([{ name: `Tarefa do ${provider}`, createdByRunId: run.id }]);

    // O log que a API entrega: quem respondeu e o uso de cada ida ao modelo.
    const page = await seam.call<{ items: { type: string; data: unknown }[] }>(user, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);
    expect(page.json.items.find((item) => item.type === "answered.by")?.data).toEqual({ provider, model: "faux-model", effort: "high" });
    expect(page.json.items.filter((item) => item.type === "usage")).toHaveLength(2);

    // A forma compativel (`RequestDto`): responsavel, texto e o rastro com provedor, modelo, chamadas e tokens.
    const lookup = await readModel(store).get(user, conversation.id);
    if (!lookup.found) throw new Error(`pedido nao encontrado: ${lookup.reason}`);
    const turn = lookup.request.turns?.[0];
    expect(lookup.request.status).toBe("completed");
    expect(lookup.request.route).toBe("model");
    expect(lookup.request.message).toBe(`Criei a tarefa do ${provider}.`);
    expect(turn?.answeredBy).toEqual({ provider, model: "faux-model", effort: "high" });
    const fields = Object.fromEntries((turn?.trace?.fields ?? []).map((field) => [field.label, field.value]));
    expect(fields).toMatchObject({ Provedor: PROVIDER_NAMES[provider], Modelo: "faux-model" });
    expect(Number(String(fields["Tokens de entrada"]).replace(/\D/g, ""))).toBeGreaterThan(0);
    expect(Number(String(fields["Tokens de saída"]).replace(/\D/g, ""))).toBeGreaterThan(0);
    expect(turn?.trace?.entries.some((entry) => entry.kind === "tool" && entry.source === "create_task")).toBe(true);
  });
}

test("o segundo turno da conversa leva a troca anterior ao modelo", async () => {
  const user = "model-user";
  const store = enqueuer();
  const resolved = await fauxFor("anthropic");
  const { ai, faux } = resolved;
  const { conversation } = await store.conversations.create({ userId: user, projectId: PROJECT, title: "Ja tem nome" });
  const model = { provider: "anthropic", model: "faux-model", effort: "medium" } as const;
  faux.setResponses([ai.fauxAssistantMessage("Prazer, Rafael.")]);
  const first = await store.enqueueTurn(conversation.id, { userId: user, turnId: "h1", payload: { text: "meu nome e Rafael", route: "model", model } });
  await seam.startWorker({ resolved });
  await seam.finished(user, first.run.id);

  let prompt = "";
  faux.setResponses([
    (context) => {
      prompt = JSON.stringify(context.messages.filter((message) => message.role === "user"));
      return ai.fauxAssistantMessage("Rafael.");
    },
  ]);
  const second = await store.enqueueTurn(conversation.id, { userId: user, turnId: "h2", payload: { text: "qual e meu nome?", route: "model", model } });
  expect((await seam.finished(user, second.run.id)).status).toBe("succeeded");

  const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
  expect(prompt).toContain(inJson(frameContent("conversa anterior, pessoa", "meu nome e Rafael")));
  expect(prompt).toContain(inJson(frameContent("conversa anterior, agente", "Prazer, Rafael.")));
});

test("cancelar o turno de modelo em andamento o cancela, e o rastro guarda quem respondia", async () => {
  const user = "model-user";
  const store = enqueuer();
  const { ai, faux, resolved } = await createFauxProvider("anthropic", { tokensPerSecond: 5 });
  faux.setResponses([ai.fauxAssistantMessage("Uma resposta bem comprida que demora a chegar ao fim, palavra por palavra, para dar tempo de cancelar.")]);
  const { run } = await store.enqueueRun({
    userId: user,
    kind: "chat-turn",
    payload: { text: "oi", route: "model", model: { provider: "anthropic", model: "faux-model", effort: "low" } },
  });

  await seam.startWorker({ resolved: { ai, faux, model: resolved.model, streamFn: resolved.streamFn } });
  await until(async () => (await store.log.read(run.id)).some((entry) => entry.type === "answered.by"), 15_000, "o modelo comecar a responder");
  const cancelled = await seam.call(user, "POST", `/api/agent-runs/${run.id}/cancel`);
  expect(cancelled.status).toBeLessThan(300);

  expect((await seam.finished(user, run.id)).status).toBe("cancelled");
});
