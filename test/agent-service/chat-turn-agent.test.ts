import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { startTestService, TOKEN, type RunningService } from "../../apps/agent-service/src/testing";
import { agentDestination } from "../../apps/worker/src/agents/chat-turn/destinations/agent";
import { openTurnHost, type TurnHost } from "../../apps/worker/src/agents/chat-turn/test-host";

/**
 * O destino `agent` do turno de conversa com `AGENT_SERVICE_URL` ligado: o laco roda no servico do agente (o de verdade, por
 * um WebSocket de loopback) e o worker so grava. O que o destino faz no worker, sem a chave, esta em
 * `apps/worker/src/agents/chat-turn/destinations/agent.integration.test.ts`.
 */
let host: TurnHost;
let service: RunningService;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  service = await startTestService();
});
afterEach(() => service.close());

const USER = "u1";

/** As opcoes do handler: o agente do worker (um modelo roteirizado so dele) e o servico (o outro modelo roteirizado). */
async function options() {
  const local = await createFauxModel();
  return {
    local,
    options: {
      destinations: [agentDestination],
      resolveDestination: () => "agent",
      agent: { provider: "faux", model: "faux", resolveModel: async () => ({ model: local.model, streamFn: local.streamFn }) },
      agentService: { url: service.url, token: TOKEN },
    },
  };
}

async function turn(text: string, conversationId?: string) {
  if (conversationId) {
    const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps" } });
    return run.id;
  }
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  return run.id;
}

test("o agente roda no servico: o texto final e o resultado do turno e o log traz a conversa do pi", async () => {
  const { local, options: opts } = await options();
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  service.faux.faux.setResponses([
    (context: never) => {
      seen = systemSeenBy(context);
      return service.faux.ai.fauxAssistantMessage("Resposta do servico.");
    },
  ] as never);
  const id = await turn("pesquise o preco do dolar");

  const run = await host.runTurn(id, opts);

  expect(run.status).toBe("succeeded");
  expect(run.result).toMatchObject({ text: "Resposta do servico." });
  expect(local.faux.state.callCount).toBe(0);
  // Sem o AGENT_RUN_TOKEN_SECRET no worker, so as capabilities sem dominio (as de dominio chegam pelo MCP do app, com o token por execucao: app-mcp.test.ts).
  expect(seen?.tools).toEqual(["run_sub_agent", "web_read"]);
  const types = (await host.log(id)).map((entry) => entry.type);
  expect(types).toEqual(expect.arrayContaining(["progress", "message"]));
  expect(await host.store.log.transcript(id)).toHaveLength(3);
});

test("a escolha de modelo do turno e a que o servico recebe", async () => {
  const { options: opts } = await options();
  const picked: unknown[] = [];
  const faux = service.faux;
  await service.close();
  service = await startTestService({
    resolveModel: async (choice) => {
      picked.push(choice);
      return { model: faux.model, streamFn: faux.streamFn, effort: choice.effort };
    },
  });
  faux.faux.setResponses([faux.ai.fauxAssistantMessage("ok")]);
  const id = await turn("oi");
  const run = await host.runTurn(id, { ...opts, agentService: { url: service.url, token: TOKEN } });

  expect(run.status).toBe("succeeded");
  expect(picked).toEqual([{ provider: "faux", model: "faux", effort: "medium" }]);
});

test("a conversa com o Gmail ligado fica no worker, mesmo com o servico configurado", async () => {
  const { local, options: opts } = await options();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Com Gmail" });
  await host.store.conversations.update(conversation.id, { meta: { gmailEnabled: true } }, USER);
  local.faux.setResponses([local.ai.fauxAssistantMessage("Respondi no worker.")]);
  const id = await turn("veja meus emails", conversation.id);

  const run = await host.runTurn(id, opts);

  expect(run.result).toMatchObject({ text: "Respondi no worker." });
  expect(service.faux.faux.state.callCount).toBe(0);
});

test("o comando /email tambem fica no worker, mesmo na primeira vez", async () => {
  const { local, options: opts } = await options();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Liga o Gmail" });
  local.faux.setResponses([local.ai.fauxAssistantMessage("Respondi no worker.")]);
  const id = await turn("/email o que chegou hoje?", conversation.id);

  const run = await host.runTurn(id, opts);

  expect(run.result).toMatchObject({ text: "Respondi no worker." });
  expect(service.faux.faux.state.callCount).toBe(0);
});

/** 400 caracteres = 100 tokens: cada troca abaixo (pergunta e resposta de 200 caracteres) custa 100 tokens. */
const cheap = (label: string) => `${label} `.padEnd(200, ".");

test("a conversa longa chega ao servico como o resumo mais as trocas dentro do orcamento, e o /compact vale tambem", async () => {
  const { local, options: opts } = await options();
  const small = { ...opts, history: { historyBudgetTokens: 250, summaryTriggerTokens: 250 } };
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Longa" });
  for (let index = 1; index <= 6; index += 1) {
    service.faux.faux.setResponses([service.faux.ai.fauxAssistantMessage(cheap(`resposta ${index}`))]);
    // No 6o turno as trocas 1 a 3 passam do gatilho: o worker as resume, com o modelo dele.
    if (index === 6) local.faux.setResponses([local.ai.fauxAssistantMessage("RESUMO DO WORKER")]);
    await host.runTurn(await turn(cheap(`pergunta ${index}`), conversation.id), small);
  }
  // O resumo e uma chamada do worker, com o modelo dele; o laco do agente roda no servico, com o outro.
  expect(local.faux.state.callCount).toBe(1);
  let user = "";
  service.faux.faux.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      user = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return service.faux.ai.fauxAssistantMessage("ok");
    },
  ] as never);

  const run = await host.runTurn(await turn("e agora?", conversation.id), small);

  expect(run.status).toBe("succeeded");
  expect(user).toContain("RESUMO DO WORKER");
  expect(user).toContain("pergunta 6");
  expect(user).not.toContain("pergunta 2");
  expect(user).not.toContain("pergunta 4");
  expect(local.faux.state.callCount).toBe(1);
  expect(user).toContain("e agora?");

  local.faux.setResponses([local.ai.fauxAssistantMessage("RESUMO MANUAL")]);
  const compact = await host.runTurn(await turn("/compact foque em X", conversation.id), small);

  expect(compact.result).toMatchObject({ text: expect.stringMatching(/^Conversa compactada: de ~\d+ para ~\d+ tokens\.$/) });
  expect((await host.store.conversations.get(conversation.id, USER))?.meta.summary).toMatchObject({ text: "RESUMO MANUAL" });
});

test("o ask_user do servico deixa a execucao Aguardando resposta, com a pergunta como resposta", async () => {
  const { options: opts } = await options();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Pergunta" });
  service.faux.faux.setResponses([
    service.faux.ai.fauxAssistantMessage([service.faux.ai.fauxToolCall("ask_user", { question: "Em qual projeto?" }, { id: "ask-1" })], {
      stopReason: "toolUse",
    }),
  ]);
  const id = await turn("crie a tarefa", conversation.id);

  const run = await host.runTurn(id, opts);

  expect(run).toMatchObject({ status: "awaiting_user", finishedAt: null, error: null, result: { text: "Em qual projeto?" } });
  expect(run.meta).toMatchObject({ askUser: { question: "Em qual projeto?", toolCallId: "ask-1" } });
  const transcript = (await host.store.log.transcript(id)) as { role: string; content: { text?: string }[] }[];
  expect(transcript.at(-1)).toMatchObject({ role: "assistant" });
  expect(transcript.at(-1)?.content[0]?.text).toBe("Em qual projeto?");
  expect(service.faux.faux.state.callCount).toBe(1);
});

test("a conversa sem o `ask-user` do worker: a execucao sem conversa nao recebe a pergunta", async () => {
  const { options: opts } = await options();
  let tools: string[] = [];
  service.faux.faux.setResponses([
    (context: never) => {
      tools = systemSeenBy(context).tools;
      return service.faux.ai.fauxAssistantMessage("ok");
    },
  ] as never);
  const id = await turn("oi");

  await host.runTurn(id, opts);

  expect(tools).not.toContain("ask_user");
});

test("o servico fora do ar volta a execucao para a fila com nova tentativa", async () => {
  const { options: opts } = await options();
  const id = await turn("oi");

  const run = await host.runTurn(id, { ...opts, agentService: { url: "http://127.0.0.1:9", token: TOKEN } });

  expect(run.status).toBe("queued");
  expect((await host.store.jobs.forRun(id))?.attempts).toBe(1);
});
