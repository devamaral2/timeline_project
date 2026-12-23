import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { createPersonAgent, readPersonAgents } from "@repo/domain";
import { SqlitePersonAgentStore } from "@repo/domain/persistence";
import type { ChoiceCompletion } from "@repo/routing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { ChatTurnHandlerOptions } from "../chat-turn";
import { loadRoleCatalog } from "../../general-agent/roles/catalog";
import { createResolveDestination } from "../route";
import { openTurnHost, type TurnHost } from "../test-host";
import { agentDestination } from "./agent";
import { fixedModels } from "../../model-choice/testing";

/**
 * O destino do agente geral no handler do `chat-turn`: o pedido que a roteadora nao entregou a uma rota fixa vai ao agente
 * com `web-access`, `sub-agent` e a capability de dominio; o texto final dele e o resultado do turno.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
});

const USER = "u1";

async function faux() {
  const model = await createFauxModel();
  const choice: Partial<ChatTurnHandlerOptions> = {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  };
  return { ...model, options: choice };
}

async function turn(text: string, payload: Record<string, unknown> = {}, conversationId?: string) {
  if (conversationId) {
    const { run } = await host.store.enqueueTurn(conversationId, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps", ...payload } });
    return run.id;
  }
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps", ...payload } });
  return run.id;
}

test("o texto final do agente e o resultado do turno, e o turno fecha concluido com o papel da roteadora (na duvida, researcher: web, sub-agente, codemode e skills a mao)", async () => {
  const { faux: script, ai, options } = await faux();
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  script.setResponses([
    (context: never) => {
      seen = systemSeenBy(context);
      return ai.fauxAssistantMessage("Voce tem reuniao as 9h.");
    },
  ] as never);
  const id = await turn("o que tenho amanha de manha?");

  const run = await host.runTurn(id, options);

  expect(run.status).toBe("succeeded");
  expect(run.result).toMatchObject({ text: "Voce tem reuniao as 9h." });
  expect(seen?.text.startsWith("# Papel: researcher")).toBe(true);
  expect(seen?.tools).toEqual(expect.arrayContaining(["web_read", "run_sub_agent", "codemode", "read_skill"]));
  // As tools de dominio do worker nao fazem parte do papel: o app chega pelo MCP (sem `BRAID_MCP_URL` aqui, so `capability.unavailable`).
  expect(seen?.tools).not.toContain("list_tasks");
  expect(run.phase).toBeNull();
});

/** O turno inteiro, com o Roteador de mentira: o agente criado pela pessoa e o quarto da lista (`agente_4`). */
async function askAgent(label: string, access: "organizador" | "researcher" | "coder") {
  const people = new SqlitePersonAgentStore(host.app.database);
  await readPersonAgents(people, USER);
  await createPersonAgent(people, USER, { name: "Nutrição", icon: "apple", when: "Refeições e receitas", how: "Use o que já tenho em casa.", access });
  const { faux: script, ai, options } = await faux();
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  script.setResponses([
    (context: never) => {
      seen = systemSeenBy(context);
      return ai.fauxAssistantMessage("Pronto.");
    },
  ] as never);
  const complete = (async () => ({ answer: label, model: "roteador-teste" })) as unknown as ChoiceCompletion;
  const id = await turn("monte o jantar de sexta");
  const run = await host.runTurn(id, { ...options, resolveDestination: createResolveDestination({ complete }) });
  expect(run.status).toBe("succeeded");
  return { id, text: seen?.text ?? "", tools: seen?.tools ?? [] };
}

test("o agente da pessoa trabalha com o acesso dele e o 'Como trabalhar' vem depois das regras do papel, sem as substituir", async () => {
  const rules = loadRoleCatalog().get("organizador").instructions;

  const { text, tools } = await askAgent("agente_4", "organizador");

  expect(text.startsWith(rules)).toBe(true);
  expect(text.indexOf("## Agente: Nutrição")).toBeGreaterThanOrEqual(rules.length);
  expect(text.indexOf("Use o que já tenho em casa.")).toBeGreaterThan(text.indexOf("## Agente: Nutrição"));
  // So o app: nem internet nem sub-agente.
  expect(tools).not.toContain("web_read");
  expect(tools).not.toContain("run_sub_agent");
});

test("o agente com acesso a codigo sem box roda como o coder sem box: sem as maos, com o nome e o jeito dele", async () => {
  const { id, text, tools } = await askAgent("agente_4", "coder");

  expect(text.startsWith(loadRoleCatalog().get("researcher").instructions)).toBe(true);
  expect(text).toContain("você não tem acesso a arquivos");
  expect(text).toContain("## Agente: Nutrição");
  expect(text).toContain("Use o que já tenho em casa.");
  expect(tools).not.toContain("bash");
  expect((await host.log(id)).find((entry) => entry.type === "role.applied")?.payload).toMatchObject({ requested: "coder", applied: "researcher" });
});

test("a Conversa responde sem identidade de agente", async () => {
  const { text } = await askAgent("conversa", "organizador");

  expect(text.startsWith("# Papel: researcher")).toBe(true);
  expect(text).not.toContain("## Agente:");
});

/** O pedido de uma conversa com o Gmail ligado (`/email`): o caminho de antes dos papeis, com a capability de dominio do worker. */
const EMAIL = "/email ";

test("a conversa com o Gmail ligado segue o caminho de antes dos papeis: a capability de dominio, a web e o sub-agente, sem papel", async () => {
  const { faux: script, ai, options } = await faux();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Com Gmail" });
  let seen: ReturnType<typeof systemSeenBy> | undefined;
  script.setResponses([
    (context: never) => {
      seen = systemSeenBy(context);
      return ai.fauxAssistantMessage("Nenhum email novo.");
    },
  ] as never);
  const id = await turn(`${EMAIL}ha algum email novo?`, {}, conversation.id);

  const run = await host.runTurn(id, options);

  expect(run.status).toBe("succeeded");
  expect(seen?.tools).toEqual(expect.arrayContaining(["list_tasks", "create_task", "apply_changes", "web_read", "run_sub_agent"]));
  expect(seen?.text.startsWith("# Papel:")).toBe(false);
});

test("o agente cria a tarefa em app.db ligada ao turno, e o turno registra o que tocou (conversa com o Gmail ligado)", async () => {
  const { faux: script, ai, options } = await faux();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Com Gmail" });
  script.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Marcar o dentista" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Criei a tarefa."),
  ]);
  const id = await turn(`${EMAIL}marque o dentista`, {}, conversation.id);

  const run = await host.runTurn(id, options);

  expect(run.result).toMatchObject({ text: "Criei a tarefa." });
  const touched = (await host.log(id)).filter((entry) => entry.type === "entity.touched");
  expect(touched).toHaveLength(1);
  expect(touched[0]?.payload).toMatchObject({ kind: "task", operation: "create" });
  const tasks = await host.app.query<{ name: string; created_by_run_id: string }>("SELECT name, created_by_run_id FROM tasks WHERE name = 'Marcar o dentista'");
  expect(tasks.rows).toEqual([{ name: "Marcar o dentista", created_by_run_id: id }]);
});

test("o prefixo fallback: e tirado: o agente recebe so o pedido", async () => {
  const { faux: script, ai, options } = await faux();
  let first = "";
  script.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      first = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return ai.fauxAssistantMessage("ok");
    },
  ] as never);
  const id = await turn("fallback: pesquise o preco do dolar");

  await host.runTurn(id, options);

  expect(first).toContain("pesquise o preco do dolar");
  expect(first).not.toContain("fallback");
});

test("a conversa: o agente do segundo turno ve as trocas anteriores na mensagem, mantendo o system prompt estatico", async () => {
  const { faux: script, ai, options } = await faux();
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Ja tem nome" });
  script.setResponses([ai.fauxAssistantMessage("Voce tem dentista as 15h.")]);
  const first = await turn("o que tenho amanha?", {}, conversation.id);
  await host.runTurn(first, options);
  let system = "";
  let user = "";
  script.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      system = systemSeenBy(context as never).text;
      user = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return ai.fauxAssistantMessage("As 15h.");
    },
  ] as never);
  const second = await turn("e a que horas?", {}, conversation.id);

  const run = await host.runTurn(second, options);

  expect(run.result).toMatchObject({ text: "As 15h." });
  expect(system).not.toContain("o que tenho amanha?");
  expect(system).not.toMatch(/Now:/);
  expect(user).toContain("o que tenho amanha?");
  expect(user).toContain("Voce tem dentista as 15h.");
  expect(user).toContain("e a que horas?");
});

test("a primeira troca de uma conversa nao tem historico no prompt", async () => {
  const { faux: script, ai, options } = await faux();
  let system = "";
  let user = "";
  script.setResponses([
    (context: { messages: { role: string; content: unknown }[] }) => {
      system = systemSeenBy(context as never).text;
      user = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
      return ai.fauxAssistantMessage("oi");
    },
  ] as never);
  const id = await turn("oi");

  await host.runTurn(id, options);

  expect(system).not.toMatch(/Conversa anterior/);
  expect(user).not.toMatch(/Conversa anterior/);
});

test("preserva sessionId entre turnos da conversa para acertar cache de prompt", async () => {
  const model = await createFauxModel();
  const seenSessions: (string | undefined)[] = [];
  model.faux.setResponses([
    (_context, streamOptions) => {
      seenSessions.push(streamOptions?.sessionId);
      return model.ai.fauxAssistantMessage("Primeira resposta.");
    },
    (_context, streamOptions) => {
      seenSessions.push(streamOptions?.sessionId);
      return model.ai.fauxAssistantMessage("Segunda resposta.");
    },
  ]);
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Cache" });
  const options: Partial<ChatTurnHandlerOptions> = {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  };
  const first = await turn("turno um", { model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" } }, conversation.id);
  await host.runTurn(first, options);
  const second = await turn("turno dois", { model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" } }, conversation.id);
  await host.runTurn(second, options);

  expect(seenSessions).toEqual([conversation.id, conversation.id]);
  const usage2 = (await host.log(second)).find((entry) => entry.type === "usage")?.payload as Record<string, unknown> | undefined;
  expect(usage2?.cacheReadTokens).toEqual(expect.any(Number));
  expect((usage2?.cacheReadTokens as number) ?? 0).toBeGreaterThan(0);
});

test("a escolha de modelo do turno e a que roda o agente", async () => {
  const picked: unknown[] = [];
  const model = await createFauxModel();
  model.faux.setResponses([model.ai.fauxAssistantMessage("ok")]);
  const id = await turn("oi", { model: { provider: "openai", model: "gpt-x", effort: "low" } });

  await host.runTurn(id, {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({
      provider: "faux",
      model: "faux",
      resolveModel: async (selection) => {
        picked.push(selection);
        return { model: model.model, streamFn: model.streamFn };
      },
    }),
  });

  expect(picked).toEqual([{ provider: "openai", model: "gpt-x" }]);
});

test("com o claude_code escolhido o agente geral usa o padrao da pessoa: o claude_code nao passa pelo pi", async () => {
  const picked: unknown[] = [];
  const model = await createFauxModel();
  model.faux.setResponses([model.ai.fauxAssistantMessage("ok")]);
  const id = await turn("oi", { model: { provider: "claude_code", model: "sonnet", effort: "low" } });

  const run = await host.runTurn(id, {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({
      provider: "faux",
      model: "faux",
      resolveModel: async (selection) => {
        picked.push(selection);
        return { model: model.model, streamFn: model.streamFn };
      },
    }),
  });

  expect(run.status).toBe("succeeded");
  expect(picked).toEqual([{ provider: "faux", model: "faux" }]);
});

test("sem modelo padrao nem escolha no turno a execucao falha sem nova tentativa, com o erro proprio", async () => {
  const id = await turn("oi");

  const run = await host.runTurn(id, { destinations: [agentDestination], resolveDestination: () => "agent" });

  expect(run.status).toBe("failed");
  expect(run.error).toMatch(/^model_key_missing: /);
  expect((await host.store.jobs.forRun(id))?.attempts).toBe(1);
});

test("provedor do catalogo: o turno registra quem respondeu e o uso (answered.by e usage)", async () => {
  const model = await createFauxModel();
  model.faux.setResponses([model.ai.fauxAssistantMessage("ok")]);
  const id = await turn("oi", { model: { provider: "openrouter", model: "x/y", effort: "medium" } });

  await host.runTurn(id, {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  });

  const log = await host.log(id);
  expect(log.find((entry) => entry.type === "answered.by")?.payload).toEqual({ provider: "openrouter", model: "x/y", effort: "medium" });
  expect(log.find((entry) => entry.type === "usage")?.payload).toMatchObject({ provider: "openrouter", model: "x/y" });
});

test("compactacao: o resumo conta em usage com purpose compaction e a primeira chamada depois dela e marcada", async () => {
  const model = await createFauxModel();
  const choice = { provider: "openrouter", model: "x/y", effort: "medium" } as const;
  // Um raciocinio de 450 mil caracteres (uns 112 mil tokens) deixa o contexto acima de 80% da janela de 128 mil.
  const huge = model.ai.fauxThinking("x".repeat(450_000));
  model.faux.setResponses([
    model.ai.fauxAssistantMessage([huge, model.ai.fauxToolCall("create_task", { name: "Marcar o dentista" }, { id: "call-1" })], { stopReason: "toolUse" }),
    model.ai.fauxAssistantMessage("## Goal\nRESUMO"),
    model.ai.fauxAssistantMessage("Criei a tarefa."),
  ]);
  const { conversation } = await host.store.conversations.create({ userId: USER, title: "Com Gmail" });
  const id = await turn(`${EMAIL}marque o dentista`, { model: choice }, conversation.id);

  const run = await host.runTurn(id, {
    destinations: [agentDestination],
    resolveDestination: () => "agent",
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) }),
  });

  expect(run.status).toBe("succeeded");
  const log = await host.log(id);
  const usage = log.filter((entry) => entry.type === "usage").map((entry) => entry.payload as Record<string, unknown>);
  // Duas rodadas do agente (1 e 2) e a chamada do resumo, que nao e rodada.
  expect(usage.map((row) => [row.round, row.purpose, row.afterCompaction])).toEqual([
    [1, undefined, undefined],
    [undefined, "compaction", undefined],
    [2, undefined, true],
  ]);
  const compaction = log.find((entry) => entry.type === "compaction")?.payload as Record<string, unknown>;
  expect(compaction).toMatchObject({ trigger: "auto", summary: "## Goal\nRESUMO", firstKeptSeq: 2 });
  expect(compaction.tokensBefore as number).toBeGreaterThan(100_000);
});

test("mostra o andamento: um progress antes do agente e nenhum passo que esconda as ferramentas dele", async () => {
  const { faux: script, ai, options } = await faux();
  script.setResponses([ai.fauxAssistantMessage("ok")]);
  const id = await turn("oi");

  await host.runTurn(id, options);

  const types = (await host.log(id)).map((entry) => entry.type);
  expect(types[0]).toBe("progress");
  expect(types).not.toContain("step.started");
});

test("cancelar enquanto o modelo pensa fecha o turno como cancelado", async () => {
  const { faux: script, options } = await faux();
  let reached!: () => void;
  const inModel = new Promise<void>((resolve) => (reached = resolve));
  script.setResponses([
    (_context: never, streamOptions: { signal?: AbortSignal } | undefined) => {
      reached();
      return new Promise((_, reject) => streamOptions?.signal?.addEventListener("abort", () => reject(streamOptions.signal?.reason)));
    },
  ] as never);
  const id = await turn("pense bastante");
  const running = host.runTurn(id, options);

  await inModel;
  expect(await host.worker()?.cancel(id, USER)).toBe("requested");
  const run = await running;

  expect(run.status).toBe("cancelled");
});
