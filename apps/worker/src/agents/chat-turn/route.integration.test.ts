import { CONTENT_RULE } from "@repo/runtime/content-frame";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { createPersonAgent, readPersonAgents, removePersonAgent, updatePersonAgent } from "@repo/domain";
import { SqlitePersonAgentStore } from "@repo/domain/persistence";
import { type ChoiceCompletion, type ChoiceRequest, type NoAnswerReason, ROUTER_SYSTEM_PROMPT } from "@repo/routing";
import { parseSensitiveDataMessage, UNTYPED_SENSITIVE_KIND } from "@repo/sanitizer";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import { createResolveDestination } from "./route";
import { namedDestination, openTurnHost, type TurnHost } from "./test-host";
import { fixedModels } from "../model-choice/testing";

/**
 * A roteadora no handler do `chat-turn`: o destino sai da decisao do modelo barato (de mentira, pela porta do de verdade) (ou do prefixo, ou da rota do payload), a decisao fica
 * no log como `routing.decision` e o turno vai ao destino escolhido, sobre `agents.db` e `app.db` de verdade.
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

/** Os agentes da pessoa `u1`: os prontos nascem na primeira leitura (agente_1 Programador, agente_2 Pesquisador, agente_3 Revisor). */
const people = () => new SqlitePersonAgentStore(host.app.database);
const receiver = async (name: string) => (await readPersonAgents(people(), "u1")).agents.find((agent) => agent.name === name)!;
/** O agente que a pessoa criou, o quarto da lista (agente_4). */
const nutrition = async () => {
  await readPersonAgents(people(), "u1");
  return createPersonAgent(people(), "u1", { name: "Nutrição", icon: "apple", when: "Refeições, receitas e mercado", how: "Use o que já tenho em casa.", access: "organizador" });
};

/** A roteadora de mentira que guarda o que recebeu. */
const asked = (label: string) => {
  const spy = watched(label);
  return { spy, request: (call = 0) => (spy.mock.calls as unknown as ChoiceRequest[][])[call]?.[0] as ChoiceRequest };
};

const NAMES = ["agent", "query", "write", "config", "model"];
const destinations = NAMES.map((name) => namedDestination(name));

/** O que a roteadora de mentira responde: um rotulo. */
const answers = (label: string, model = "roteador-teste") => (async () => ({ model, answer: label })) as unknown as ChoiceCompletion;

/** A roteadora de mentira sem resposta, com o motivo. */
const silent = (reason: NoAnswerReason) => (async () => ({ answer: null, reason })) as unknown as ChoiceCompletion;

/** A mesma roteadora de mentira, contando as chamadas. */
const watched = (label: string) => {
  const spy = vi.fn(answers(label));
  return spy as typeof spy & ChoiceCompletion;
};

const options = (complete: ChoiceCompletion, extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations,
  resolveDestination: createResolveDestination({ complete }),
  ...extra,
});

const resolveAnything = async () => ({ model: {}, streamFn: () => undefined }) as never;
const withModel = { models: fixedModels({ provider: "teste", model: "m", resolveModel: resolveAnything }) };

async function turn(text: string, payload: Record<string, unknown> = {}) {
  const { run } = await host.store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text, route: "steps", ...payload } });
  return run.id;
}

const decisionOf = async (runId: string) => {
  const updates = (await host.log(runId)).filter((entry) => entry.type === "routing.decision");
  expect(updates.length).toBeLessThanOrEqual(1);
  const [update] = updates;
  if (!update) return undefined;
  const parsed = parseAgentRunUpdateData("routing.decision", update.payload);
  expect(parsed?.success).toBe(true);
  return update.payload as Record<string, unknown>;
};

test.each([
  ["consulta", "query"],
  ["registro", "write"],
])("o rotulo %s manda o turno ao destino %s e grava a decisao da roteadora", async (label, destination) => {
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(answers(label)));

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: destination });
  expect(await decisionOf(id)).toMatchObject({ destination, source: "router", model: "roteador-teste", confidence: 1, label, answers: {} });
});

test.each([
  ["corrija o bug no repositorio", "agente_1", "Programador", "coder"],
  ["pesquise o preco do dolar", "agente_2", "Pesquisador", "researcher"],
  ["confira este texto", "agente_3", "Revisor", "organizador"],
] as const)("o pedido que combina com um agente e dele, com o acesso e o retrato dele: %s", async (text, label, name, role) => {
  const id = await turn(text);

  const run = await host.runTurn(id, options(answers(label)));

  expect(run.result).toEqual({ text: "agent" });
  const agent = await receiver(name);
  expect(await decisionOf(id)).toMatchObject({
    destination: "agent",
    source: "router",
    label,
    role,
    roleSource: "router",
    agent: { id: agent.id, name, icon: agent.icon, role, how: agent.how, model: null },
  });
});

test("o agente criado pela pessoa entra na lista do Roteador, lido do banco a cada pedido", async () => {
  const agent = await nutrition();
  const { spy, request } = asked("agente_4");
  const id = await turn("monte o jantar de sexta");

  await host.runTurn(id, options(spy));

  expect(request().choices).toEqual(["SENSIVEL", "consulta", "registro", "config", "conversa", "agente_1", "agente_2", "agente_3", "agente_4"]);
  expect(request().user).toContain('{"rotulo":"agente_4","nome":"Nutrição","quando_usar":"Refeições, receitas e mercado","pode_usar":"só o app"}');
  // Quem trabalha por tras nao recebe pedidos.
  expect(request().user).not.toContain("Verificador");
  expect(request().user).not.toContain("Subagente");
  expect(await decisionOf(id)).toMatchObject({ role: "organizador", agent: { id: agent.id, name: "Nutrição", how: "Use o que já tenho em casa." } });
});

test("a Conversa responde com app e internet, sem agente", async () => {
  const id = await turn("escreve um poema");

  await host.runTurn(id, options(answers("conversa")));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "agent", source: "router", role: "researcher", roleSource: "router" });
  expect(decision).not.toHaveProperty("agent");
});

test("sem agentes que recebem pedidos, so ha os rotulos de sempre e a Conversa responde", async () => {
  for (const name of ["Programador", "Pesquisador", "Revisor"]) await removePersonAgent(people(), "u1", (await receiver(name)).id);
  const { spy, request } = asked("conversa");
  const id = await turn("corrija o bug");

  await host.runTurn(id, options(spy));

  expect(request().choices).toEqual(["SENSIVEL", "consulta", "registro", "config", "conversa"]);
  expect(request().user).toBe("<pedido>\ncorrija o bug\n</pedido>");
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", role: "researcher" });
});

test("o agente removido enquanto o Roteador escolhia nao responde: e a Conversa, sem codigo", async () => {
  const programmer = await receiver("Programador");
  const complete = (async () => {
    await removePersonAgent(people(), "u1", programmer.id);
    return { answer: "agente_1", model: "m" };
  }) as unknown as ChoiceCompletion;
  const id = await turn("corrija o bug");

  await host.runTurn(id, options(complete));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "agent_removed", role: "researcher", roleSource: "fallback" });
  expect(decision).not.toHaveProperty("agent");
});

test("o texto livre do agente passa de novo pelo sanitizador antes de ir ao modelo e ao registro", async () => {
  await readPersonAgents(people(), "u1");
  // O dominio nao sanitiza (a API o faz ao salvar): o que escapou chega mascarado.
  await createPersonAgent(people(), "u1", { name: "Banco", icon: "wallet", when: "Extratos. a senha é Tigre#2024", how: "Meu CPF é 123.456.789-09.", access: "organizador" });
  const { spy, request } = asked("agente_4");
  const id = await turn("quanto gastei?");

  await host.runTurn(id, options(spy));

  expect(request().user).not.toContain("Tigre#2024");
  expect(request().user).toContain("[REDACTED:");
  expect(JSON.stringify(await decisionOf(id))).not.toContain("123.456.789-09");
});

test("o Roteador recebe o pedido anterior da conversa e quem o respondeu, como contexto", async () => {
  await nutrition();
  const { conversation } = await host.store.conversations.create({ userId: "u1", title: "Jantar" });
  const send = async (text: string, label: string) => {
    const { spy, request } = asked(label);
    const { run } = await host.store.enqueueTurn(conversation.id, { userId: "u1", turnId: `t-${text}`, payload: { text, route: "steps" } });
    await host.runTurn(run.id, options(spy));
    return { user: request().user, decision: await decisionOf(run.id) };
  };

  const first = await send("monte o jantar de sexta", "agente_4");
  expect(first.user).not.toContain("<contexto>");
  const second = await send("/app continua", "agente_4");
  expect(second.user).toContain('{"pedido_anterior":"monte o jantar de sexta","respondido_por":"Nutrição"}');
  const third = await send("escreva um poema", "conversa");
  expect(third.user).toContain('"pedido_anterior":"continua"');
  const fourth = await send("e outro", "conversa");
  expect(fourth.user).toContain('{"pedido_anterior":"escreva um poema","respondido_por":"Conversa"}');
});

test.each(["consulta", "registro", "config"])("depois de um turno de %s, o contexto diz que foi ele quem respondeu, nao a Conversa", async (label) => {
  const { conversation } = await host.store.conversations.create({ userId: "u1", title: "Agenda" });
  const enqueue = async (text: string) => (await host.store.enqueueTurn(conversation.id, { userId: "u1", turnId: `t-${text}`, payload: { text, route: "steps" } })).run.id;
  // A configuracao so vai ao destino dela com um modelo disponivel.
  await host.runTurn(await enqueue("o que eu tenho hoje?"), options(answers(label), withModel));
  const { spy, request } = asked(label);

  await host.runTurn(await enqueue("e amanha?"), options(spy));

  expect(request().user).toContain(`"respondido_por":"${label}"`);
});

test("o pedido anterior recusado por dado sensivel nao volta como contexto", async () => {
  const { conversation } = await host.store.conversations.create({ userId: "u1", title: "Segredo" });
  const enqueue = async (text: string) => (await host.store.enqueueTurn(conversation.id, { userId: "u1", turnId: `t-${text}`, payload: { text, route: "steps" } })).run.id;
  await host.runTurn(await enqueue("meu login e rafa e a senha e a de sempre"), options(answers("SENSIVEL")));
  const { spy, request } = asked("conversa");

  await host.runTurn(await enqueue("continua"), options(spy));

  expect(request().user).not.toContain("de sempre");
});

test("o texto com dado sensivel que a pessoa mandou enviar mesmo assim chega a roteadora, sem o rotulo que o recusa", async () => {
  const { conversation } = await host.store.conversations.create({ userId: "u1", title: "Aceite" });
  const text = "a senha é Tigre#2024, guarde";
  const enqueue = async (turnId: string, allowed: object) =>
    (await host.store.enqueueTurn(conversation.id, { userId: "u1", turnId, payload: { text, route: "steps", ...allowed } })).run.id;
  const { spy, request } = asked("conversa");

  expect((await host.runTurn(await enqueue("t-1", {}), options(spy))).status).toBe("failed");
  expect(spy).not.toHaveBeenCalled();
  expect((await host.runTurn(await enqueue("t-2", { allowSensitive: true }), options(spy))).status).toBe("succeeded");

  expect(request().user).toContain("Tigre#2024");
  expect(request().choices).not.toContain("SENSIVEL");
});

test("a conversa com o Gmail ligado segue sem agente: o Roteador nao os ve e a decisao nao credita nenhum", async () => {
  const { conversation } = await host.store.conversations.create({ userId: "u1", title: "Com Gmail" });
  await host.store.conversations.update(conversation.id, { meta: { gmailEnabled: true } }, "u1");
  const { spy, request } = asked("conversa");
  const { run } = await host.store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "o que chegou?", route: "steps" } });

  await host.runTurn(run.id, options(spy));

  expect(request().choices).toEqual(["SENSIVEL", "consulta", "registro", "config", "conversa"]);
  expect(await decisionOf(run.id)).not.toHaveProperty("agent");
});

test("os outros destinos nao gravam papel nem agente", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(answers("consulta")));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "query", source: "router" });
  expect(decision).not.toHaveProperty("role");
  expect(decision).not.toHaveProperty("agent");
});

test("a roteadora recebe o pedido sem prefixo, entre marcas, numa chamada so com os rotulos", async () => {
  const complete = watched("consulta");
  const id = await turn("/app o que tenho amanha?");

  await host.runTurn(id, options(complete));

  expect(complete).toHaveBeenCalledTimes(1);
  const request = (complete.mock.calls as unknown as ChoiceRequest[][])[0]?.[0] as ChoiceRequest;
  expect(request.user.endsWith("<pedido>\no que tenho amanha?\n</pedido>")).toBe(true);
  expect(request.choices).toContain("SENSIVEL");
  // A regra do conteudo de fora vai no sistema da roteadora, que continua fixo.
  expect(request.system).toBe(`${ROUTER_SYSTEM_PROMPT}\n\n${CONTENT_RULE}`);
});

test("o rotulo de dado sensivel falha a execucao com sensitive_data: sem destino, sem ferramenta e sem nova tentativa", async () => {
  const complete = watched("SENSIVEL");
  const run = vi.fn(async () => ({ text: "nunca" }));
  const id = await turn("meu login é rafa e a senha é a mesma de sempre, confere o extrato");

  const finished = await host.runTurn(id, options(complete, { destinations: NAMES.map((name) => ({ name, run })) }));

  expect(finished.status).toBe("failed");
  expect(parseSensitiveDataMessage(finished.error ?? "")).toBe(UNTYPED_SENSITIVE_KIND);
  expect(await decisionOf(id)).toBeUndefined();
  expect((await host.log(id)).map((entry) => entry.type)).not.toContain("tool.started");
  expect(run).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledTimes(1);
  const job = await host.store.database.get(sql`SELECT attempts FROM agent_jobs WHERE run_id = ${id}`);
  expect(job).toMatchObject({ attempts: 1 });
});

test.each([
  ["meu login é rafa e a senha é Tigre#2024, confere o extrato", "password"],
  ["paga com o cartão 4111 1111 1111 1111", "card"],
])("a ordem do turno: com o sanitizador recusando, a roteadora nao e chamada: %s", async (text, kind) => {
  const complete = watched("registro");
  const id = await turn(text);

  const run = await host.runTurn(id, options(complete));

  expect(run.status).toBe("failed");
  expect(parseSensitiveDataMessage(run.error ?? "")).toBe(kind);
  expect(complete).not.toHaveBeenCalled();
  expect(await decisionOf(id)).toBeUndefined();
});

test.each(["no_key", "no_provider", "unavailable", "timeout", "out_of_list"] as const)(
  "sem resposta da roteadora (%s) responde a Conversa (researcher, nunca codigo), e o motivo diz qual foi o caso",
  async (reason) => {
    const id = await turn("o que tenho amanha?");

    const run = await host.runTurn(id, options(silent(reason)));

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "agent" });
    expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: `router_${reason}`, model: null, role: "researcher", roleSource: "fallback" });
  },
);

test("um rotulo que nao existe vai ao agente geral como fallback", async () => {
  const id = await turn("talvez consultar");

  const run = await host.runTurn(id, options(answers("talvez")));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "router_out_of_list" });
});

test("o /email vai ao agente geral sem chamar a roteadora", async () => {
  const complete = watched("consulta");
  const id = await turn("/email o que chegou hoje?");

  const run = await host.runTurn(id, options(complete));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "forced", role: "researcher" });
});

test("o prefixo fallback: pula a roteadora e grava a decisao forcada", async () => {
  const complete = watched("consulta");
  const id = await turn("fallback: o que tenho amanha?");

  const run = await host.runTurn(id, options(complete));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
});

test("config com o modelo do ambiente disponivel vai ao destino config", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(answers("config"), withModel));

  expect(run.result).toEqual({ text: "config" });
  expect(await decisionOf(id)).toMatchObject({ destination: "config", source: "router" });
});

test("config sem modelo no ambiente cai no agente geral, numa unica decisao que guarda o rotulo da roteadora", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(answers("config")));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "model_unavailable", model: "roteador-teste", label: "config", role: "researcher" });
});

test("config com modelo no ambiente mas sem credencial (o catalogo recusa) tambem cai no agente geral", async () => {
  const { ModelUnavailableError } = await import("@repo/agents");
  const id = await turn("troca para o claude");
  const refusing = {
    models: fixedModels({
      provider: "openrouter",
      model: "x",
      resolveModel: async () => {
        throw new ModelUnavailableError("sem chave");
      },
    }),
  };

  const run = await host.runTurn(id, options(answers("config"), refusing as never));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", reason: "model_unavailable" });
});

test("config com a escolha do usuario no payload usa a escolha, mesmo sem modelo no ambiente", async () => {
  const id = await turn("troca o modelo", { model: { provider: "openai", model: "gpt-x", effort: "low" } });

  const run = await host.runTurn(id, options(answers("config"), { models: fixedModels({ resolveModel: resolveAnything }) }));

  expect(run.result).toEqual({ text: "config" });
});

test("a rota de modelo do payload vai ao destino model, sem roteadora e sem decisao", async () => {
  const complete = watched("consulta");
  const id = await turn("oi", { route: "model", model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } });

  const run = await host.runTurn(id, options(complete));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "model" });
  expect(await decisionOf(id)).toBeUndefined();
});

test("o estado fino do turno: a fase de roteamento e limpa quando o destino foi escolhido", async () => {
  const phases: (string | null)[] = [];
  const spy: typeof host.store.runs.setPhase = host.store.runs.setPhase.bind(host.store.runs);
  vi.spyOn(host.store.runs, "setPhase").mockImplementation(async (runId, phase) => {
    phases.push(phase);
    return spy(runId, phase);
  });
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(answers("consulta")));

  expect(phases).toEqual(["routing", null]);
  expect(run.phase).toBeNull();
});

test("cancelar durante a chamada a roteadora fecha o turno como cancelado, sem decisao", async () => {
  let reached!: () => void;
  const inCall = new Promise<void>((resolve) => (reached = resolve));
  // Como a porta de verdade: o cancelamento nao lanca, volta como "sem resposta".
  const hanging = (async (request: ChoiceRequest) => {
    reached();
    await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve(), { once: true }));
    return { answer: null, reason: "cancelled" };
  }) as unknown as ChoiceCompletion;
  const id = await turn("o que tenho amanha?");
  const running = host.runTurn(id, options(hanging));

  await inCall;
  expect(await host.worker()?.cancel(id, "u1")).toBe("requested");
  const run = await running;

  expect(run.status).toBe("cancelled");
  expect(await decisionOf(id)).toBeUndefined();
});

test("nova tentativa da mesma execucao reaproveita o routing.decision gravado e nao chama a roteadora nem troca o destino", async () => {
  let routerCalls = 0;
  const complete = (async () => {
    routerCalls += 1;
    return routerCalls === 1 ? { answer: null, reason: "unavailable" } : { answer: "registro", model: "m" };
  }) as unknown as ChoiceCompletion;
  let agentAttempts = 0;
  const retryableDestinations = NAMES.map((name) =>
    name === "agent"
      ? {
          name,
          run: async () => {
            agentAttempts += 1;
            if (agentAttempts === 1) throw new Error("Request timed out.");
            return { text: "agent" };
          },
        }
      : namedDestination(name),
  );
  const id = await turn("crie uma tarefa na agenda");

  const handlerOptions = {
    destinations: retryableDestinations,
    resolveDestination: createResolveDestination({ complete }),
  };

  const firstAttempt = await host.runTurn(id, handlerOptions);
  expect(firstAttempt.status).toBe("queued");
  await host.store.database.execute(sql`UPDATE agent_jobs SET available_at = '1970-01-01T00:00:00.000Z' WHERE run_id = ${id}`);
  const run = await host.runTurn(id, handlerOptions);

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: "agent" });
  expect(routerCalls).toBe(1);
  expect(agentAttempts).toBe(2);
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "router_unavailable", role: "researcher", roleSource: "fallback" });
});

test("a nova tentativa usa o retrato gravado: mudar ou remover o agente nao muda o turno nem chama o Roteador de novo", async () => {
  const agent = await nutrition();
  const complete = watched("agente_4");
  let attempts = 0;
  const flaky = NAMES.map((name) =>
    name === "agent"
      ? {
          name,
          run: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error("Request timed out.");
            return { text: "agent" };
          },
        }
      : namedDestination(name),
  );
  const id = await turn("monte o jantar");
  const handlerOptions = { destinations: flaky, resolveDestination: createResolveDestination({ complete }) };
  await host.runTurn(id, handlerOptions);
  await updatePersonAgent(people(), "u1", agent.id, { name: "Cozinha", how: "Outro jeito." });
  await removePersonAgent(people(), "u1", agent.id);
  await host.store.database.execute(sql`UPDATE agent_jobs SET available_at = '1970-01-01T00:00:00.000Z' WHERE run_id = ${id}`);

  await host.runTurn(id, handlerOptions);

  expect(complete).toHaveBeenCalledTimes(1);
  expect(await decisionOf(id)).toMatchObject({ agent: { id: agent.id, name: "Nutrição", how: "Use o que já tenho em casa." } });
});
