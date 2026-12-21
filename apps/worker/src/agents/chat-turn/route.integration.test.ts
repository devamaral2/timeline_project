import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { type BonsaiCompletion, type BonsaiRequest, RoutingUnavailableError } from "@repo/routing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import { createResolveDestination } from "./route";
import { namedDestination, openTurnHost, type TurnHost } from "./test-host";

/**
 * A roteadora no handler do `chat-turn`: o destino sai da decisao do Bonsai (ou do prefixo, ou da rota do payload), a decisao fica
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

/** O que o Bonsai responde: um rotulo. */
const bonsai = (label: string, model = "bonsai-teste"): BonsaiCompletion => async () => ({ model, text: label });

const failing = (reason: "no_url" | "provider"): BonsaiCompletion => async () => {
  throw new RoutingUnavailableError(reason);
};

const options = (complete: BonsaiCompletion, extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations,
  resolveDestination: createResolveDestination({ complete }),
  ...extra,
});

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

test.each([
  ["consulta", "query"],
  ["registro", "write"],
])("o rotulo %s manda o turno ao destino %s e grava a decisao do Bonsai", async (label, destination) => {
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(bonsai(label)));

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: destination });
  expect(await decisionOf(id)).toMatchObject({ destination, source: "bonsai", model: "bonsai-teste", confidence: 1, label, answers: {} });
});

test.each([
  ["escreve um poema", "conversa", "nenhuma", "organizador"],
  ["pesquise o preco do dolar", "internet", "internet", "researcher"],
  ["corrija o bug no repositorio", "codigo", "codigo", "coder"],
  ["pesquise a documentacao e atualize o codigo", "internet+codigo", "ambos", "coder"],
] as const)("o destino agent grava as ferramentas e o papel que o Bonsai escolheu: %s", async (text, label, tools, role) => {
  const id = await turn(text);

  const run = await host.runTurn(id, options(bonsai(label)));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "bonsai", tools, role, roleSource: "bonsai" });
});

test("os outros destinos nao gravam papel nem ferramentas", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(bonsai("consulta")));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "query", source: "bonsai" });
  expect(decision).not.toHaveProperty("role");
  expect(decision).not.toHaveProperty("tools");
});

test("o Bonsai recebe o pedido sem prefixo, entre marcas, numa chamada so com os rotulos", async () => {
  const complete = vi.fn(bonsai("consulta"));
  const id = await turn("/app o que tenho amanha?");

  await host.runTurn(id, options(complete));

  expect(complete).toHaveBeenCalledTimes(1);
  const request = complete.mock.calls[0]?.[0] as BonsaiRequest;
  expect(request.user).toBe("<pedido>\no que tenho amanha?\n</pedido>");
  expect(request.choices).toContain("SENSIVEL");
});

test.each([
  ["meu login é rafa e a senha é a mesma de sempre, confere o extrato", "SENSIVEL", "bonsai"],
  ["meu login é rafa e a senha é Tigre#2024, confere o extrato", "SENSIVEL", "password"],
  ["paga com o cartão 4111 1111 1111 1111", "registro", "card"],
])("dado sensivel no pedido falha a execucao com sensitive_data, sem destino e sem nova tentativa: %s", async (text, label, detector) => {
  const complete = vi.fn(bonsai(label));
  const id = await turn(text);

  const run = await host.runTurn(id, options(complete));

  expect(run.status).toBe("failed");
  expect(run.error).toMatch(/^sensitive_data:/);
  expect(run.error).toContain(detector);
  expect(await decisionOf(id)).toBeUndefined();
  // O sanitizador (#446) barra antes da roteadora; o rotulo so pega o que ele deixa passar.
  expect(complete).toHaveBeenCalledTimes(detector === "bonsai" ? 1 : 0);
  const job = await host.store.database.get(sql`SELECT attempts FROM agent_jobs WHERE run_id = ${id}`);
  expect(job).toMatchObject({ attempts: 1 });
});

test("o Bonsai fora do ar grava o papel de fallback (researcher)", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(failing("provider")));

  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", role: "researcher", roleSource: "fallback" });
});

test("um rotulo que nao existe vai ao agente geral como fallback", async () => {
  const id = await turn("talvez consultar");

  const run = await host.runTurn(id, options(bonsai("talvez")));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "bonsai_label" });
});

test("o prefixo fallback: pula o Bonsai e grava a decisao forcada", async () => {
  const complete = vi.fn(bonsai("consulta"));
  const id = await turn("fallback: o que tenho amanha?");

  const run = await host.runTurn(id, options(complete));

  expect(complete).not.toHaveBeenCalled();
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
});

test.each([
  ["no_url", "bonsai_no_url"],
  ["provider", "bonsai_provider"],
] as const)("Bonsai fora do ar (%s) vai ao agente geral e registra o motivo", async (reason, recorded) => {
  const id = await turn("o que tenho amanha?");

  const run = await host.runTurn(id, options(failing(reason)));

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: recorded, model: null });
});

test("config com o modelo do ambiente disponivel vai ao destino config", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(bonsai("config"), withModel));

  expect(run.result).toEqual({ text: "config" });
  expect(await decisionOf(id)).toMatchObject({ destination: "config", source: "bonsai" });
});

test("config sem modelo no ambiente cai no agente geral, numa unica decisao que guarda o rotulo do Bonsai", async () => {
  const id = await turn("troca para o claude");

  const run = await host.runTurn(id, options(bonsai("config")));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "model_unavailable", model: "bonsai-teste", label: "config", role: "researcher" });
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

  const run = await host.runTurn(id, options(bonsai("config"), refusing as never));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", reason: "model_unavailable" });
});

test("config com a escolha do usuario no payload usa a escolha, mesmo sem modelo no ambiente", async () => {
  const id = await turn("troca o modelo", { model: { provider: "openai", model: "gpt-x", effort: "low" } });

  const run = await host.runTurn(id, options(bonsai("config"), { agent: { resolveModel: withModel.agent.resolveModel } }));

  expect(run.result).toEqual({ text: "config" });
});

test("a rota de modelo do payload vai ao destino model, sem roteadora e sem decisao", async () => {
  const complete = vi.fn(bonsai("consulta"));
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

  const run = await host.runTurn(id, options(bonsai("consulta")));

  expect(phases).toEqual(["routing", null]);
  expect(run.phase).toBeNull();
});

test("cancelar durante a chamada ao Bonsai fecha o turno como cancelado, sem decisao", async () => {
  let reached!: () => void;
  const inCall = new Promise<void>((resolve) => (reached = resolve));
  const hanging = (async (request: { signal?: AbortSignal }) => {
    reached();
    await new Promise((_, reject) => request.signal?.addEventListener("abort", () => reject(request.signal?.reason)));
  }) as unknown as BonsaiCompletion;
  const id = await turn("o que tenho amanha?");
  const running = host.runTurn(id, options(hanging));

  await inCall;
  expect(await host.worker()?.cancel(id, "u1")).toBe("requested");
  const run = await running;

  expect(run.status).toBe("cancelled");
  expect(await decisionOf(id)).toBeUndefined();
});

test("nova tentativa da mesma execucao reaproveita o routing.decision gravado e nao chama o Bonsai nem troca o destino", async () => {
  let bonsaiCalls = 0;
  const complete = (async () => {
    bonsaiCalls += 1;
    if (bonsaiCalls === 1) throw new RoutingUnavailableError("provider");
    return bonsai("registro")({} as never);
  }) as BonsaiCompletion;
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
  expect(bonsaiCalls).toBe(1);
  expect(agentAttempts).toBe(2);
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "fallback", reason: "bonsai_provider", role: "researcher", roleSource: "fallback" });
});
