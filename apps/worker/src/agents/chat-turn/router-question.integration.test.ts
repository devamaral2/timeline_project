import { RunFailedError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { createPersonAgent, readPersonAgents, removePersonAgent } from "@repo/domain";
import { SqlitePersonAgentStore } from "@repo/domain/persistence";
import type { ChoiceCompletion, ChoiceRequest, SchemaCompletion, SchemaRequest } from "@repo/routing";
import { CONTENT_RULE } from "@repo/runtime/content-frame";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { z } from "zod";
import { fixedModels } from "../model-choice/testing";
import { ASK_USER_TOOL } from "./ask-user/ask-user";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import type { Destination } from "./destination";
import { agentDestination } from "./destinations/agent";
import { askDestination } from "./destinations/ask";
import { queryDestination } from "./destinations/query";
import { writeDestination } from "./destinations/write";
import { createResolveDestination } from "./route";
import { openTurnHost, type TurnHost } from "./test-host";

/**
 * A pergunta do Roteador (spec #509, #514) pelo laco de verdade do worker: o pedido que serve a mais de um agente acaba numa
 * pergunta com opcoes, a opcao tocada vai direto a quem a atende e a resposta escrita volta ao Roteador com o pedido original.
 * Os modelos sao de mentira.
 */
const USER = "u1";
const TRIP = "Veja a viagem para Recife";
const QUESTION = "O que você quer fazer com a viagem para Recife?";

let host: TurnHost;
/** O que o Roteador responde, na ordem das chamadas, e o que ele recebeu. */
let labels: string[];
let routed: ChoiceRequest[];
/** O que a segunda chamada responde (`null`: sem resposta) e quantas vezes cada formato foi pedido. */
let reply: unknown;
let written: SchemaRequest<z.ZodType>[];
/** Cada modelo pedido pelo agente do turno, na ordem. */
let resolved: string[];
/** O que o agente do turno leu (sistema e mensagens), uma entrada por chamada. */
let seen: string[];
/** O que o modelo do agente responde em vez de "Pronto.". */
let script: unknown[];
let faux: Awaited<ReturnType<typeof createFauxModel>>;

beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  // A nova tentativa fica disponivel na hora.
  host.store = new AgentsStore(host.temp.database, { retryDelayMs: () => 0, cancelPollMs: 20 });
  labels = ["perguntar"];
  routed = [];
  written = [];
  resolved = [];
  seen = [];
  script = [];
  reply = {
    pergunta: QUESTION,
    opcoes: [
      { texto: "Pesquisar voos e hotéis", quem: "agente_2" },
      { texto: "Planejar as refeições", quem: "agente_4" },
      { texto: "Pôr as datas na agenda", quem: "conversa" },
    ],
  };
  faux = await createFauxModel();
  faux.faux.setResponses(
    Array.from({ length: 10 }, () => (context: unknown) => {
      seen.push(JSON.stringify(context));
      return script.shift() ?? faux.ai.fauxAssistantMessage("Pronto.");
    }) as never,
  );
});

const people = () => new SqlitePersonAgentStore(host.app.database);
const agent = async (name: string) => (await readPersonAgents(people(), USER)).agents.find((found) => found.name === name)!;

/** O agente que a pessoa criou, o quarto da lista (`agente_4`), com modelo proprio. */
const nutrition = async () => {
  await readPersonAgents(people(), USER);
  return createPersonAgent(people(), USER, {
    name: "Nutrição", icon: "apple", when: "Refeições e receitas", access: "organizador", model: { provider: "teste", model: "do-agente", effort: "low" },
  });
};

const complete = (async (request: ChoiceRequest) => {
  routed.push(request);
  return { answer: labels.shift() ?? "conversa", model: "roteador-teste" };
}) as unknown as ChoiceCompletion;

/** A porta do esquema de mentira: so a segunda chamada do Roteador (`pergunta`) tem resposta. */
const freeSchema = (async (request: SchemaRequest<z.ZodType>) => {
  written.push(request);
  const parsed = request.schema.safeParse(reply);
  return parsed.success ? { answer: parsed.data, model: "roteador-teste" } : { answer: null, reason: "unavailable" };
}) as unknown as SchemaCompletion;

const options = (extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations: [agentDestination, askDestination, queryDestination, writeDestination],
  resolveDestination: createResolveDestination({ complete }),
  freeSchema,
  models: fixedModels({
    provider: "teste",
    model: "da-conversa",
    resolveModel: async (selection) => {
      resolved.push(selection.model);
      return { model: faux.model, streamFn: faux.streamFn };
    },
  }),
  ...extra,
});

let conversationId: string;
let turns = 0;
beforeEach(async () => {
  await nutrition();
  conversationId = (await host.store.conversations.create({ userId: USER, title: "Viagem" })).conversation.id;
});

async function send(text: string, payload: Record<string, unknown> = {}, extra: Partial<ChatTurnHandlerOptions> = {}) {
  turns += 1;
  const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t${turns}`, payload: { text, route: "steps", ...payload } });
  return { id: run.id, run: await host.runTurn(run.id, options(extra)) };
}

const decisionOf = async (runId: string) => {
  const updates = (await host.log(runId)).filter((entry) => entry.type === "routing.decision");
  expect(updates).toHaveLength(1);
  const parsed = parseAgentRunUpdateData("routing.decision", updates[0]?.payload);
  expect(parsed?.success).toBe(true);
  return updates[0]?.payload as Record<string, unknown>;
};

const spoken = async (runId: string) =>
  (await host.log(runId))
    .filter((entry) => entry.type === "message")
    .map((entry) => (entry.payload as { message: { role: string; content: { text?: string }[] } }).message)
    .filter((message) => message.role === "assistant")
    .map((message) => message.content.map((block) => block.text ?? "").join(""));

test("na duvida o turno acaba na pergunta com as opcoes, a execucao fica Aguardando resposta e nenhum agente roda", async () => {
  const { id, run } = await send(TRIP);

  const options = [
    { id: "1", text: "Pesquisar voos e hotéis", agent: { id: (await agent("Pesquisador")).id, name: "Pesquisador", icon: "search" } },
    { id: "2", text: "Planejar as refeições", agent: { id: (await agent("Nutrição")).id, name: "Nutrição", icon: "apple" } },
    { id: "3", text: "Pôr as datas na agenda" },
  ];
  expect(run).toMatchObject({ status: "awaiting_user", finishedAt: null, result: { text: QUESTION } });
  expect(run.meta.askUser).toEqual({ question: QUESTION, options });
  expect(await decisionOf(id)).toMatchObject({ destination: "ask", label: "perguntar", source: "router", question: { text: QUESTION, options } });
  expect(await spoken(id)).toEqual([QUESTION]);
  expect(resolved).toEqual([]);
});

test("as duas chamadas do Roteador, a que escolhe e a que escreve a pergunta, levam a regra do conteudo de fora", async () => {
  await send(TRIP);

  expect(routed[0]?.system).toContain(CONTENT_RULE);
  expect(written[0]?.system).toContain(CONTENT_RULE);
});

test("a opcao tocada vai direto ao agente dela, sem o Roteador, com o modelo dele, e ele enxerga o pedido original", async () => {
  const asked = await send(TRIP);

  const { id, run } = await send("Planejar as refeições", { answerTo: { runId: asked.id, optionId: "2" } });

  expect(run.status).toBe("succeeded");
  expect(routed).toHaveLength(1);
  expect(written).toHaveLength(1);
  expect(await decisionOf(id)).toMatchObject({
    destination: "agent",
    source: "forced",
    role: "organizador",
    agent: { id: (await agent("Nutrição")).id, name: "Nutrição" },
    replyTo: { runId: asked.id, optionId: "2" },
  });
  expect(resolved).toEqual(["do-agente"]);
  expect(seen[0]).toContain(TRIP);
  expect(seen[0]).toContain(QUESTION);
  expect(seen[0]).toContain("Planejar as refeições");
});

test("a opcao da Conversa responde sem agente, com app e internet", async () => {
  const asked = await send(TRIP);

  const { id } = await send("Pôr as datas na agenda", { answerTo: { runId: asked.id, optionId: "3" } });

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "agent", source: "forced", role: "researcher" });
  expect(decision).not.toHaveProperty("agent");
  expect(routed).toHaveLength(1);
});

test("na conversa que passou a usar o Gmail a opcao tocada segue sem agente: sem o modelo dele, sem web e sem sub-agente", async () => {
  const asked = await send(TRIP);
  await host.store.conversations.update(conversationId, { meta: { gmailEnabled: true } }, USER);

  const { id, run } = await send("Planejar as refeições", { answerTo: { runId: asked.id, optionId: "2" } });

  expect(run.status).toBe("succeeded");
  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "agent", source: "forced", replyTo: { runId: asked.id, optionId: "2" } });
  expect(decision).not.toHaveProperty("agent");
  expect(resolved).toEqual(["da-conversa"]);
  expect(seen[0]).not.toContain("web_read");
  expect(seen[0]).not.toContain("run_sub_agent");
  expect(seen[0]).toContain("apply_changes");
});

test("o agente da opcao removido nesse meio tempo vira a Conversa", async () => {
  const asked = await send(TRIP);
  await removePersonAgent(people(), USER, (await agent("Nutrição")).id);

  const { id, run } = await send("Planejar as refeições", { answerTo: { runId: asked.id, optionId: "2" } });

  expect(run.status).toBe("succeeded");
  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ source: "fallback", reason: "agent_removed", role: "researcher" });
  expect(decision).not.toHaveProperty("agent");
  expect(routed).toHaveLength(1);
});

test("a resposta escrita passa pelo Roteador com o pedido original, a pergunta e a resposta, sem perguntar de novo", async () => {
  const asked = await send(TRIP);
  labels = ["perguntar"];

  const { id, run } = await send("quero comer bem por lá");

  const [, second] = routed;
  expect(second?.choices).not.toContain("perguntar");
  expect(second?.user).toContain(`{"pedido_original":"${TRIP}","pergunta":"${QUESTION}"}`);
  expect(second?.user).toContain('{"opcao":"Planejar as refeições","quem_atende":"Nutrição"}');
  expect(second?.user).toContain("<pedido>\nquero comer bem por lá\n</pedido>");
  // O modelo insistiu num rotulo que nao foi oferecido: responde a Conversa, sem outra pergunta.
  expect(run.status).toBe("succeeded");
  expect(written).toHaveLength(1);
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", replyTo: { runId: asked.id } });
  expect(seen[0]).toContain(TRIP);
  expect(seen[0]).toContain("quero comer bem por lá");
});

test.each(["consulta", "registro"])("a resposta escrita que vai a %s nao usa o caminho rapido, e quem responde enxerga o pedido original", async (label) => {
  await send(TRIP);
  labels = [label];

  const { run } = await send("o que já marquei");

  // Na escrita o modelo de mentira nao grava nada, e o turno acaba como o de qualquer escrita vazia.
  if (label === "consulta") expect(run.status).toBe("succeeded");
  else expect(run.error).toMatch(/^empty:/);
  // So a chamada que escreveu a pergunta: o comando rapido leria so a resposta.
  expect(written).toHaveLength(1);
  expect(seen[0]).toContain(TRIP);
});

// A resposta sozinha ("so registre") nao cita tipo nenhum: o que se pediu esta no pedido original, e sem os tipos ele viraria nota.
test("sem a conferencia, o registro pedido antes da pergunta num tipo da pessoa nao vira nota: a resposta diz que os tipos nao puderam ser lidos", async () => {
  await host.workspace.custom?.createType({
    userId: USER,
    runId: "seed",
    idempotencyKey: "seed",
    definition: { name: "Conta de luz", icon: "home", hue: 48, fields: [{ key: "valor", label: "Valor", type: "number", unit: "R$" }], layout: [{ type: "figures", main: "valor" }] },
    values: { valor: 301.2 },
    name: "Conta de novembro",
    origin: "model",
  });
  const silent = (async () => ({ answer: null, reason: "unavailable" })) as unknown as ChoiceCompletion;
  script = [faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "Conta de dezembro", content: "341,95 reais" }] } as never, { id: "c1" })], { stopReason: "toolUse" })];
  await send("conta de luz de dezembro: 341,95 reais");
  labels = ["registro"];

  const { run } = await send("pode guardar", {}, { freeModel: silent });

  expect(run.result).toEqual({ text: "Não consegui ler os seus tipos agora, então não gravei nada. Tente de novo em instantes." });
  expect((await host.app.query("SELECT name FROM artifacts WHERE type = 'text'")).rows).toEqual([]);
  expect(seen).toEqual([]);
});

test("a mensagem enviada antes de a pergunta existir nao e uma resposta a ela", async () => {
  labels = ["perguntar", "perguntar"];
  const queued = [];
  for (const [turnId, text] of [["q1", TRIP], ["q2", "e marca o dentista"]] as const) {
    queued.push((await host.store.enqueueTurn(conversationId, { userId: USER, turnId, payload: { text, route: "steps" } })).run.id);
  }
  const [first = "", second = ""] = queued;

  await host.runTurn(first, options());
  await host.runTurn(second, options());

  expect(routed[1]?.user).not.toContain("<pergunta>");
  expect(await decisionOf(second)).not.toHaveProperty("replyTo");
  // Mas tambem nao se pergunta de novo.
  expect(routed[1]?.choices).not.toContain("perguntar");
});

test("a referencia que nao e de uma pergunta desta conversa e ignorada: o texto passa pelo Roteador", async () => {
  const asked = await send(TRIP);
  conversationId = (await host.store.conversations.create({ userId: USER, title: "Outra" })).conversation.id;

  const { id } = await send("Planejar as refeições", { answerTo: { runId: asked.id, optionId: "2" } });

  expect(routed).toHaveLength(2);
  expect(await decisionOf(id)).not.toHaveProperty("replyTo");
});

/** O agente que o turno escolhe falha sem nova tentativa. */
const broken: Destination = {
  name: "agent",
  async run() {
    throw new RunFailedError("o modelo caiu", false);
  },
};
const failing = { destinations: [broken] };

/** Um turno que a pessoa cancelou antes de o worker o pegar. */
async function cancelled(text: string): Promise<void> {
  turns += 1;
  const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t${turns}`, payload: { text, route: "steps" } });
  await host.store.jobs.requestCancel(run.id, USER);
}

test.each([
  ["a resposta escrita falhou", async () => {
    await send("quero comer bem por lá", {}, failing);
  }],
  ["a opcao tocada falhou", async (askedId: string) => {
    await send("Planejar as refeições", { answerTo: { runId: askedId, optionId: "2" } }, failing);
  }],
  ["o turno foi cancelado", async () => {
    await cancelled("quero comer bem por lá");
  }],
  ["duas falhas seguidas e um /compact no meio", async () => {
    await send("quero comer bem por lá", {}, failing);
    await cancelled("/compact");
    await send("quero comer bem mesmo", {}, failing);
  }],
  ["mais falhas seguidas do que uma leitura da conversa traz", async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) await cancelled("quero comer bem por lá");
  }],
])("a pergunta segue em aberto quando %s: a resposta escrita ainda responde a ela, sem outra pergunta", async (_label, fail) => {
  const asked = await send(TRIP);
  await fail(asked.id);
  const before = routed.length;
  labels = ["perguntar"];

  const { id, run } = await send("o que der para comer bem");

  const last = routed[before];
  expect(last?.choices).not.toContain("perguntar");
  expect(last?.user).toContain(`{"pedido_original":"${TRIP}","pergunta":"${QUESTION}"}`);
  // O texto que falhou nao vira contexto: o pedido anterior da conversa e o da pergunta.
  expect(last?.user).not.toContain("quero comer bem");
  expect(run.status).toBe("succeeded");
  expect(await decisionOf(id)).toMatchObject({ replyTo: { runId: asked.id } });
  expect(seen.at(-1)).toContain(TRIP);
});

test("se escrever a pergunta falha, responde a Conversa", async () => {
  reply = null;

  const { id, run } = await send(TRIP);

  expect(run.status).toBe("succeeded");
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "question_unavailable", role: "researcher" });
  expect(run.meta.askUser).toBeUndefined();
});

test("o texto da pergunta sai mascarado de onde for gravado", async () => {
  reply = { pergunta: "Uso a senha é Tigre#2024?", opcoes: [{ texto: "Sim", quem: "conversa" }, { texto: "Não", quem: "agente_1" }] };

  const { id, run } = await send(TRIP);

  expect(run.status).toBe("awaiting_user");
  const everything = JSON.stringify([run.meta, run.result, await host.log(id)]);
  expect(everything).not.toContain("Tigre#2024");
  expect(everything).toContain("[REDACTED:");
});

test("a nova tentativa usa a pergunta gravada: nenhum modelo de novo e uma fala so", async () => {
  let attempts = 0;
  const flaky: Destination = {
    name: "ask",
    async run(ctx) {
      const outcome = await askDestination.run(ctx);
      attempts += 1;
      if (attempts === 1) throw new Error("caiu depois de perguntar");
      return outcome;
    },
  };
  const { id } = await send(TRIP, {}, { destinations: [agentDestination, flaky] });

  await host.worker()?.tick();
  await host.worker()?.idle();

  expect(attempts).toBe(2);
  expect((await host.store.runs.get(id))?.status).toBe("awaiting_user");
  expect(routed).toHaveLength(1);
  expect(written).toHaveLength(1);
  expect(await spoken(id)).toEqual([QUESTION]);
});

test("depois da pergunta de um agente (ask_user) o Roteador nao pergunta, e ela continua sem opcoes", async () => {
  labels = ["conversa", "perguntar"];
  script = [faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall(ASK_USER_TOOL, { question: "Qual mês?" } as never, { id: "q1" })], { stopReason: "toolUse" })];

  const first = await send(TRIP);
  await send("março");

  expect((await host.store.runs.get(first.id))?.meta.askUser).toEqual({ question: "Qual mês?", toolCallId: "q1" });
  expect(routed[0]?.choices).toContain("perguntar");
  expect(routed[1]?.choices).not.toContain("perguntar");
});

test("sem conversa nao ha a quem perguntar", async () => {
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: TRIP, route: "steps" } });

  await host.runTurn(run.id, options());

  expect(routed[0]?.choices).not.toContain("perguntar");
});
