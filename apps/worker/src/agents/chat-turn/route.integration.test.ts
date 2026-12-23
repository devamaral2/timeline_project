import { CONTENT_RULE } from "@repo/agents";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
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
beforeEach(() => host.reset());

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
  ["escreve um poema", "conversa", "nenhuma", "organizador"],
  ["pesquise o preco do dolar", "internet", "internet", "researcher"],
  ["corrija o bug no repositorio", "codigo", "codigo", "coder"],
  ["pesquise a documentacao e atualize o codigo", "internet+codigo", "ambos", "coder"],
] as const)("o destino agent grava as ferramentas e o papel que a roteadora escolheu: %s", async (text, label, tools, role) => {
  const id = await turn(text);

  const run = await host.runTurn(id, options(answers(label)));

  expect(run.result).toEqual({ text: "agent" });
  expect(await decisionOf(id)).toMatchObject({ destination: "agent", source: "router", tools, role, roleSource: "router" });
});

test("os outros destinos nao gravam papel nem ferramentas", async () => {
  const id = await turn("o que tenho amanha?");

  await host.runTurn(id, options(answers("consulta")));

  const decision = await decisionOf(id);
  expect(decision).toMatchObject({ destination: "query", source: "router" });
  expect(decision).not.toHaveProperty("role");
  expect(decision).not.toHaveProperty("tools");
});

test("a roteadora recebe o pedido sem prefixo, entre marcas, numa chamada so com os rotulos", async () => {
  const complete = watched("consulta");
  const id = await turn("/app o que tenho amanha?");

  await host.runTurn(id, options(complete));

  expect(complete).toHaveBeenCalledTimes(1);
  const request = (complete.mock.calls as unknown as ChoiceRequest[][])[0]?.[0] as ChoiceRequest;
  expect(request.user).toBe("<pedido>\no que tenho amanha?\n</pedido>");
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
  "sem resposta da roteadora (%s) o pedido vai ao agente geral como researcher, e o motivo diz qual foi o caso",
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
