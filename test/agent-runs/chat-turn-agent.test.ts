import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { BONSAI_TEST_URL, CHAT_TITLE_ANSWER } from "../e2e/model-mocks.mjs";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { namedDestination } from "../../apps/worker/src/agents/chat-turn/test-host";
import { agentDestination } from "../../apps/worker/src/agents/chat-turn/destinations/agent";
import { type ApiWorkerSeam, type DetailDto, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * O turno de conversa de ponta a ponta com a roteadora e o agente geral de verdade, na costura API + worker: a execucao entra no
 * `agents.db`, o worker a roteia pelo Bonsai (HTTP simulado por MSW, o mesmo mock do e2e), roda o agente geral com o modelo
 * roteirizado do pi e a API entrega o log. Ainda nao ha rota que crie turnos (S20): o turno e enfileirado pelo store.
 */
let seam: ApiWorkerSeam;
let stopMock: () => void;
const stores: AgentsStore[] = [];
const previousUrl = process.env.BONSAI_URL;

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam();
  // O endereco do Bonsai de mentira, para o worker (mesmo processo) o ler a cada turno.
  process.env.BONSAI_URL = BONSAI_TEST_URL;
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam?.close();
  stopMock?.();
  if (previousUrl === undefined) delete process.env.BONSAI_URL;
  else process.env.BONSAI_URL = previousUrl;
});

function enqueuer() {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  return store;
}

async function chat(user: string, texts: string[], title?: string) {
  const store = enqueuer();
  const { conversation } = await store.conversations.create({ userId: user, ...(title ? { title } : {}) });
  const runs = [];
  for (const [index, text] of texts.entries()) {
    runs.push((await store.enqueueTurn(conversation.id, { userId: user, turnId: `${user}-t${index}`, payload: { text, route: "steps" } })).run);
  }
  return { store, conversation, runs };
}

const updatesOf = async (user: string, runId: string) => (await seam.readStream(user, runId)).frames.map((frame) => frame.update);
const decisionOf = async (user: string, runId: string) => {
  const found = (await updatesOf(user, runId)).filter((update) => update.type === "routing.decision");
  expect(found).toHaveLength(1);
  expect(parseAgentRunUpdateData("routing.decision", found[0]?.data)?.success).toBe(true);
  return found[0]?.data as Record<string, unknown>;
};

test("o Bonsai responde conversa: o agente geral responde, a decisao do Bonsai fica no log e a conversa ganha titulo", async () => {
  const user = "ct-user-1";
  const { store, conversation, runs } = await chat(user, ["me conta uma curiosidade"]);
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage('{"title":"Curiosidades"}'), ai.fauxAssistantMessage("O mel nunca estraga.")]);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("succeeded");
  expect((await store.runs.get(runs[0]?.id ?? ""))?.result).toMatchObject({ text: "O mel nunca estraga." });
  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ destination: "agent", source: "bonsai", model: "bonsai-e2e", tools: "nenhuma", role: "organizador" });
  const types = (await updatesOf(user, runs[0]?.id ?? "")).map((update) => update.type);
  expect(types).toEqual(expect.arrayContaining(["run.queued", "routing.decision", "title", "progress", "message"]));
  expect(types.at(-1)).toBe("run.finished");
  expect((await store.conversations.get(conversation.id, user))?.title).toBe("Curiosidades");
});

test("um pedido bonsai-consulta vai ao destino de consulta: o Bonsai (HTTP) escolheu, com a decisao valida no log", async () => {
  const user = "ct-user-2";
  const { runs } = await chat(user, ["bonsai-consulta o que tenho amanha?"], "Ja tem nome");
  await seam.startWorker({
    resolved: await createFauxModel(),
    chatTurn: { destinations: [namedDestination("query", "consulta feita"), agentDestination] },
  });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("succeeded");
  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ destination: "query", source: "bonsai", model: "bonsai-e2e", confidence: 1, label: "consulta" });
});

test("o prefixo fallback: pula o Bonsai, mesmo quando o Bonsai mandaria o pedido a outro destino", async () => {
  const user = "ct-user-3";
  const { store, runs } = await chat(user, ["fallback: bonsai-consulta o que tenho amanha?"], "Ja tem nome");
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage("Resposta direta.")]);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never, chatTurn: { destinations: [namedDestination("query", "NAO"), agentDestination] } });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("succeeded");
  expect((await store.runs.get(runs[0]?.id ?? ""))?.result).toMatchObject({ text: "Resposta direta." });
  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ destination: "agent", source: "forced", model: null });
});

test("Bonsai fora do ar (503): o agente geral responde e a decisao diz por que", async () => {
  const user = "ct-user-4";
  const { store, runs } = await chat(user, ["bonsai-fora uma pergunta"], "Ja tem nome");
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage("Respondi mesmo assim.")]);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("succeeded");
  expect((await store.runs.get(runs[0]?.id ?? ""))?.result).toMatchObject({ text: "Respondi mesmo assim." });
  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ destination: "agent", source: "fallback", reason: "bonsai_provider", model: null });
});

test("sem BONSAI_URL o agente geral responde, sem chamar a rede", async () => {
  const user = "ct-user-5";
  const { runs } = await chat(user, ["bonsai-consulta o que tenho amanha?"], "Ja tem nome");
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage("Sem Bonsai.")]);
  delete process.env.BONSAI_URL;
  try {
    await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });
    const detail = await seam.finished(user, runs[0]?.id ?? "");
    expect(detail.status).toBe("succeeded");
  } finally {
    process.env.BONSAI_URL = BONSAI_TEST_URL;
  }

  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ destination: "agent", source: "fallback", reason: "bonsai_no_url", role: "researcher" });
});

test("o Bonsai ve uma senha: o turno falha com sensitive_data e a API entrega o codigo do erro", async () => {
  const user = "ct-user-6";
  const { runs } = await chat(user, ["bonsai-sensivel minha senha do banco e Tigre#2024"], "Ja tem nome");
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage("nunca")]);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("failed");
  const types = (await updatesOf(user, runs[0]?.id ?? "")).map((update) => update.type);
  expect(types).not.toContain("routing.decision");
  expect(types).not.toContain("message");
  const finished = (await updatesOf(user, runs[0]?.id ?? "")).find((update) => update.type === "run.finished");
  expect(finished?.data).toMatchObject({ status: "failed", error: expect.stringMatching(/^sensitive_data:/) });
});

test("a conversa de dois turnos: o segundo ve o primeiro, e o titulo nasce uma vez", async () => {
  const user = "ct-user-7";
  const { store, conversation, runs } = await chat(user, ["qual a capital da Franca?", "e a da Italia?"]);
  const { faux, ai, model, streamFn } = await createFauxModel();
  let system = "";
  let userMessage = "";
  faux.setResponses([
    ai.fauxAssistantMessage('{"title":"Capitais europeias"}'),
    ai.fauxAssistantMessage("Paris."),
    (context: { messages: { role: string; content: unknown }[] }) => {
      system = systemSeenBy(context as never).text;
      userMessage = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return ai.fauxAssistantMessage("Roma.");
    },
  ] as never);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const second = await seam.finished(user, runs[1]?.id ?? "");

  expect(second.status).toBe("succeeded");
  expect((await store.runs.get(runs[1]?.id ?? ""))?.result).toMatchObject({ text: "Roma." });
  expect(system).not.toContain("qual a capital da Franca?");
  expect(userMessage).toContain("qual a capital da Franca?");
  expect(userMessage).toContain("Paris.");
  expect((await store.conversations.get(conversation.id, user))?.title).toBe("Capitais europeias");
  expect((await updatesOf(user, runs[1]?.id ?? "")).some((update) => update.type === "title")).toBe(false);
});

test("cancelar pela API enquanto o agente pensa fecha o turno como cancelado", async () => {
  const user = "ct-user-8";
  const { runs } = await chat(user, ["pense bastante"], "Ja tem nome");
  const { faux, ai, model, streamFn } = await createFauxModel();
  let reached = false;
  faux.setResponses([
    (_context: never, options: { signal?: AbortSignal } | undefined) => {
      reached = true;
      return new Promise((_, reject) => options?.signal?.addEventListener("abort", () => reject(options.signal?.reason)));
    },
    ai.fauxAssistantMessage("nunca"),
  ] as never);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never });
  await until(() => reached, 15_000, "o agente comecar");

  const cancel = await seam.call(user, "POST", `/api/agent-runs/${runs[0]?.id}/cancel`);
  expect([200, 202]).toContain(cancel.status);
  const detail: DetailDto = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("cancelled");
});

test("com o modelo por HTTP (o mock do e2e): resposta do roteiro, titulo pela ferramenta chat_title, quem respondeu e o uso", async () => {
  const user = "ct-user-9";
  const { store, conversation, runs } = await chat(user, ["agente-rapido uma pergunta curta"]);
  await seam.startWorker({ http: true });

  const detail = await seam.finished(user, runs[0]?.id ?? "");

  expect(detail.status).toBe("succeeded");
  expect((await store.runs.get(runs[0]?.id ?? ""))?.result).toMatchObject({ text: "Feito." });
  expect((await store.conversations.get(conversation.id, user))?.title).toBe(CHAT_TITLE_ANSWER);
  const types = (await updatesOf(user, runs[0]?.id ?? "")).map((update) => update.type);
  expect(types).toEqual(expect.arrayContaining(["routing.decision", "title", "answered.by", "usage"]));
  expect(await decisionOf(user, runs[0]?.id ?? "")).toMatchObject({ source: "bonsai", model: "bonsai-e2e" });
});
