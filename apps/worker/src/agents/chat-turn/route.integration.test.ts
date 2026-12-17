import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { RoutingUnavailableError, type StructuredCompletion } from "@repo/routing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import { createResolveDestination } from "./route";
import { namedDestination, openTurnHost, type TurnHost } from "./test-host";

/**
 * A roteadora no handler do `chat-turn`: o destino sai da decisao do JEV (ou do prefixo, ou da rota do payload), a decisao fica
 * no log como `routing.decision` e o turno vai ao destino escolhido, sobre `agents.db` e `app.db` de verdade.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(() => host.reset());

const NAMES = ["agent", "query", "write", "config", "model"];
const destinations = NAMES.map((name) => namedDestination(name));

/** O que o JEV responde: `yes` so nas perguntas dadas (com a probabilidade), `no` nas outras. */
const jev = (yes: Record<string, number> = {}, model = "jev-teste"): StructuredCompletion =>
  (async () => ({
    model,
    value: {
      answers: Object.fromEntries(
        ["query", "write", "config", "web", "code"].map((name) => [name, name in yes ? { choice: "yes", probability: yes[name] } : { choice: "no", probability: 0.99 }]),
      ),
    },
  })) as unknown as StructuredCompletion;

const failing = (reason: "no_api_key" | "provider"): StructuredCompletion =>
  (async () => {
    throw new RoutingUnavailableError(reason);
  }) as unknown as StructuredCompletion;

const options = (complete: StructuredCompletion, extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations,
  resolveDestination: createResolveDestination({ complete }),
  ...extra,
});

/** Com `AGENT_SERVICE_URL` o worker tem o servico do agente: so ai ha papel (P1). */
const withService = { agentService: { url: "http://127.0.0.1:3800", token: "t".repeat(32) } };

const withModel = { agent: { provider: "teste", model: "m", resolveModel: async () => ({ model: {}, streamFn: () => undefined }) as never } };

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

test.each([["query"], ["write"]])("um yes certo em %s manda o turno ao destino e grava a decisao do JEV", async (destination) => {
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(jev({ [destination]: 0.99 })));

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: destination });
  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination, source: "jev", model: "jev-teste" });
  expect(decision?.confidence).toBeCloseTo(0.98);
  expect(decision?.answers).toMatchObject({ [destination]: { choice: "yes", probability: 0.99 } });
});

test("nenhum yes e uma tarefa de agente: vai ao agente geral, decidido pelo JEV", async () => {
  const id = await turn("pesquise o preco do dolar");

  const run = await host.runTurn(id, options(jev()));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "jev" });
});

test.each([
  ["pesquise o preco do dolar", { web: 0.99 }, "researcher", "jev"],
  ["corrija o bug no repositorio", { code: 0.99 }, "coder", "jev"],
  ["crie uma tarefa", {}, "organizador", "jev"],
  ["algo que nao sei classificar", { web: 0.6 }, "researcher", "fallback"],
] as const)("com o servico do agente, o destino agent grava o papel que o JEV escolheu: %s", async (text, yes, role, roleSource) => {
  const id = await turn(text);

  await host.runTurn(id, options(jev(yes), withService));

  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "jev", role, roleSource });
});

test("os outros destinos nao gravam papel, mesmo com web sim", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(jev({ query: 0.99, web: 0.99 }), withService));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "query", source: "jev" });
  expect(decision).not.toHaveProperty("role");
});

test("sem o servico do agente o JEV recebe so as tres perguntas de antes e a decisao nao leva papel", async () => {
  const complete = vi.fn(jev());
  const id = await turn("pesquise o preco do dolar");

  await host.runTurn(id, options(complete as unknown as StructuredCompletion));

  const request = complete.mock.calls[0]?.[0] as unknown as { questions: string[]; system: string };
  expect(request.questions).toEqual(["query", "write", "config"]);
  expect(request.system).not.toContain("## web");
  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "agent", source: "jev" });
  expect(decision).not.toHaveProperty("role");
  expect(decision).not.toHaveProperty("roleSource");
  expect(Object.keys((decision as { answers: object }).answers).sort()).toEqual(["config", "query", "write"]);
});

test("com o servico do agente o JEV recebe as cinco perguntas, numa chamada so", async () => {
  const complete = vi.fn(jev());
  const id = await turn("pesquise o preco do dolar");

  await host.runTurn(id, options(complete as unknown as StructuredCompletion, withService));

  expect(complete).toHaveBeenCalledTimes(1);
  expect((complete.mock.calls[0]?.[0] as unknown as { questions: string[] } | undefined)?.questions).toEqual(["query", "write", "config", "web", "code"]);
});

test("o prefixo fallback: sem o servico do agente grava a decisao forcada sem papel", async () => {
  const id = await turn("fallback: o que tenho amanha?");

  await host.runTurn(id, options(jev()));

  expect(await decisionOf(id)).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" });
});

test("a roteadora fora do ar sem o servico do agente tambem nao grava papel", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(failing("provider")));

  expect(await decisionOf(id)).not.toHaveProperty("role");
});

test("um yes incerto vai ao agente geral como fallback", async () => {
  const id = await turn("talvez consultar");

  const run = await host.runTurn(id, options(jev({ query: 0.6 })));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain" });
});

test("o prefixo fallback: pula o JEV e grava a decisao forcada", async () => {
  const complete = vi.fn(jev({ query: 0.99 }));
  const id = await turn("fallback: o que tenho amanha?");

  const run = await host.runTurn(id, options(complete as unknown as StructuredCompletion, withService));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
});

test.each([
  ["no_api_key", "jev_no_api_key"],
  ["provider", "jev_provider"],
] as const)("JEV fora do ar (%s) vai ao agente geral e registra o motivo", async (reason, recorded) => {
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(failing(reason)));

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: recorded, model: null });
});

test("config com o modelo do ambiente disponivel vai ao destino config", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(jev({ config: 0.99 }), withModel));

  expect(run.result).toEqual({ text: "config" });
  expect(await decisionOf(id)).toMatchObject({ destination: "config", source: "jev" });
});

test("config sem modelo no ambiente cai no agente geral, numa unica decisao que guarda as respostas do JEV", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(jev({ config: 0.99 })));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({
    destination: "agent",
    source: "fallback",
    reason: "model_unavailable",
    model: "jev-teste",
    answers: { config: { choice: "yes" } },
  });
});

test("config com modelo no ambiente mas sem credencial (o catalogo recusa) tambem cai no agente geral", async () => {
  const { ModelUnavailableError } = await import("@repo/agents");
  const id = await turn("troca para o claude");
  const refusing = {
    agent: {
      provider: "openrouter",
      model: "x",
      resolveModel: async () => {
        throw new ModelUnavailableError("sem chave");
      },
    },
  };

  const run = await host.runTurn(id, options(jev({ config: 0.99 }), refusing as never));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", reason: "model_unavailable" });
});

test("config com a escolha do usuario no payload usa a escolha, mesmo sem modelo no ambiente", async () => {
  const id = await turn("troca o modelo", { model: { provider: "openai", model: "gpt-x", effort: "low" } });

  const run = await host.runTurn(id, options(jev({ config: 0.99 }), { agent: { resolveModel: withModel.agent.resolveModel } }));

  expect(run.result).toEqual({ text: "config" });
});

test("a rota de modelo do payload vai ao destino model, sem roteadora e sem decisao", async () => {
  const complete = vi.fn(jev({ query: 0.99 }));
  const id = await turn("oi", { route: "model", model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } });

  const run = await host.runTurn(id, options(complete as unknown as StructuredCompletion));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "model" });
  expect(await decisionOf(id)).toBeUndefined();
});

test("a roteadora recebe o pedido sem prefixo, a tela do pedido e a hora em que ele chegou", async () => {
  const complete = vi.fn(jev());
  const id = await turn("/app o que tenho amanha?", { context: { screen: "agenda", entityId: "abc" } });

  const run = await host.runTurn(id, options(complete as unknown as StructuredCompletion));

  const [call] = complete.mock.calls;
  const state = JSON.parse(((call?.[0] ?? { prompt: "" }) as { prompt: string }).prompt);
  expect(state).toMatchObject({ message: "o que tenho amanha?", screen: { screen: "agenda", entityId: "abc" }, now: run.createdAt.toISOString() });
  expect(typeof state.nowLocal).toBe("string");
});

test("o estado fino do turno: a fase de roteamento e limpa quando o destino foi escolhido", async () => {
  const phases: (string | null)[] = [];
  const spy: typeof host.store.runs.setPhase = host.store.runs.setPhase.bind(host.store.runs);
  vi.spyOn(host.store.runs, "setPhase").mockImplementation(async (runId, phase) => {
    phases.push(phase);
    return spy(runId, phase);
  });
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(jev({ query: 0.99 })));

  expect(phases).toEqual(["routing", null]);
  expect(run.phase).toBeNull();
});

test("cancelar durante a chamada ao JEV fecha o turno como cancelado, sem decisao", async () => {
  let reached!: () => void;
  const inCall = new Promise<void>((resolve) => (reached = resolve));
  const hanging = (async (request: { signal?: AbortSignal }) => {
    reached();
    await new Promise((_, reject) => request.signal?.addEventListener("abort", () => reject(request.signal?.reason)));
  }) as unknown as StructuredCompletion;
  const id = await turn("o que tenho amanha?");
  const running = host.runTurn(id, options(hanging));

  await inCall;
  expect(await host.worker()?.cancel(id, "u1")).toBe("requested");
  const run = await running;

  expect(run.status).toBe("cancelled");
  expect(await decisionOf(id)).toBeUndefined();
});

test("nova tentativa da mesma execucao reaproveita o routing.decision gravado e nao chama o JEV nem troca o destino", async () => {
  let jevCalls = 0;
  const complete = (async () => {
    jevCalls += 1;
    if (jevCalls === 1) throw new RoutingUnavailableError("provider");
    return jev({ write: 0.99 })({} as never);
  }) as unknown as StructuredCompletion;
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
    ...withService,
  };

  const firstAttempt = await host.runTurn(id, handlerOptions);
  expect(firstAttempt.status).toBe("queued");
  await host.store.database.execute(sql`UPDATE agent_jobs SET available_at = '1970-01-01T00:00:00.000Z' WHERE run_id = ${id}`);
  const run = await host.runTurn(id, handlerOptions);

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: "agent" });
  expect(jevCalls).toBe(1);
  expect(agentAttempts).toBe(2);
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "jev_provider", role: "researcher", roleSource: "fallback" });
});
