import { describe, expect, it, vi } from "vitest";
import type { StructuredCompletion, StructuredRequest } from "./ports";
import { RoutingUnavailableError } from "./ports";
import { decideRoute } from "./route";

const QUESTIONS = ["query", "write", "config"] as const;
type Question = (typeof QUESTIONS)[number];
type Answers = Record<Question, { choice: "yes" | "no"; probability: number }>;

/** Uma resposta do modelo: a probabilidade e a da escolha dada. */
const sure = (choice: "yes" | "no", probability = 0.99) => ({ choice, probability });

/** Todas `no`, menos o destino dado (se houver); `over` troca respostas pelo nome da pergunta. */
function answers(route?: Question, over: Partial<Answers> = {}): { answers: Answers } {
  const base = Object.fromEntries(QUESTIONS.map((name) => [name, sure(name === route ? "yes" : "no")])) as Answers;
  return { answers: { ...base, ...over } };
}

/** A porta com a resposta combinada; um `Error` na resposta vira a falha da chamada. */
function scripted(respond: (request: StructuredRequest<never>) => { answers: Answers } | Error) {
  const complete = vi.fn(async (request: StructuredRequest<never>) => {
    const out = respond(request);
    if (out instanceof Error) throw out;
    return { value: out, model: "jev-test" };
  });
  return { complete, port: complete as unknown as StructuredCompletion };
}

/** O pedido que a porta recebeu na primeira chamada. */
function firstRequest(complete: { mock: { calls: unknown[][] } }): StructuredRequest<never> {
  const request = complete.mock.calls[0]?.[0];
  if (!request) throw new Error("a porta nao foi chamada");
  return request as StructuredRequest<never>;
}

/** Um relogio que anda `step` ms a cada leitura. */
function ticking(step = 5, start = Date.parse("2026-12-12T12:00:00Z")) {
  let at = start - step;
  return () => (at += step);
}

const input = { message: "pedido" };

describe("decideRoute: o destino pela resposta do modelo", () => {
  it.each(["query", "write", "config"] as const)("um unico sim certo em %s escolhe esse destino", async (route) => {
    const { port } = scripted(() => answers(route));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: route, source: "jev", model: "jev-test" });
    expect(decision.reason).toBeUndefined();
  });

  it("tres respostas nao: e uma tarefa de agente, sem motivo de fallback", async () => {
    const { port } = scripted(() => answers());
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: "agent", source: "jev", model: "jev-test" });
    expect(decision.reason).toBeUndefined();
  });
});

describe("decideRoute: a certeza minima de 0,7", () => {
  // Numa pergunta de sim ou nao a confianca e 2p - 1: 0,7 de confianca e 0,85 de probabilidade.
  it("um sim com confianca exatamente 0,7 nao e certo: vai ao agente como fallback incerto", async () => {
    const { port } = scripted(() => answers(undefined, { write: sure("yes", 0.85) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision.answers.write?.confidence).toBe(0.7);
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain", confidence: 0 });
  });

  it("um sim logo acima de 0,7 de confianca escolhe o destino", async () => {
    const { port } = scripted(() => answers(undefined, { write: sure("yes", 0.851) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: "write", source: "jev" });
    expect(decision.confidence).toBeCloseTo(0.702, 6);
  });

  it("a confianca do destino e a da resposta que o escolheu", async () => {
    const { port } = scripted(() => answers("query", { query: sure("yes", 0.95) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision.confidence).toBeCloseTo(0.9, 6);
    expect(decision.answers.query).toMatchObject({ choice: "yes", probability: 0.95 });
  });

  it("um sim incerto nao escolhe destino e fica registrado com as respostas", async () => {
    const { port } = scripted(() => answers(undefined, { config: sure("yes", 0.6) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain" });
    expect(decision.answers.config).toMatchObject({ choice: "yes", probability: 0.6 });
  });

  it("um nao incerto nas outras perguntas nao atrapalha o sim certo", async () => {
    const { port } = scripted(() => answers("write", { query: sure("no", 0.55) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: "write", source: "jev" });
  });

  it("tres nao: a confianca e a da menos segura das tres", async () => {
    const { port } = scripted(() => answers(undefined, { query: sure("no", 0.9), write: sure("no", 0.75) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision.destination).toBe("agent");
    expect(decision.confidence).toBeCloseTo(0.5, 6);
  });

  it("probabilidade 0,5 ou menos vira confianca 0, nunca negativa", async () => {
    const { port } = scripted(() => answers(undefined, { query: sure("no", 0.3) }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision.answers.query?.confidence).toBe(0);
  });
});

describe("decideRoute: mais de um sim", () => {
  it("dois sins certos nao escolhem destino: o pedido mistura coisas e vai ao agente", async () => {
    const { port } = scripted(() => answers("write", { query: sure("yes") }));
    const decision = await decideRoute(input, { complete: port, clock: ticking() });
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain", confidence: 0 });
    expect(decision.answers.query?.choice).toBe("yes");
    expect(decision.answers.write?.choice).toBe("yes");
  });
});

describe("decideRoute: a roteadora fora do ar", () => {
  it.each([
    ["sem chave", new RoutingUnavailableError("no_api_key"), "jev_no_api_key"],
    ["provedor fora", new RoutingUnavailableError("provider"), "jev_provider"],
    ["erro qualquer da porta", new Error("timeout"), "jev_error"],
  ])("%s vai ao agente, sem modelo e sem respostas", async (_, error, reason) => {
    const { port } = scripted(() => error);
    const decision = await decideRoute(input, { complete: port, clock: ticking(30) });
    expect(decision).toEqual({
      destination: "agent", confidence: 0, answers: {}, latencyMs: 30, model: null, source: "fallback", reason,
    });
  });

  it("uma resposta que o schema recusa (porta sem validar) vai ao agente como erro", async () => {
    const complete = (async () => ({ value: { answers: { query: sure("yes") } }, model: "x" })) as unknown as StructuredCompletion;
    const decision = await decideRoute(input, { complete, clock: ticking() });
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "jev_error", model: null });
  });

  it("um pedido cancelado propaga o cancelamento em vez de virar fallback", async () => {
    const controller = new AbortController();
    const abort = new Error("cancelado");
    const { port } = scripted(() => {
      controller.abort();
      return abort;
    });
    await expect(decideRoute(input, { complete: port, clock: ticking(), signal: controller.signal })).rejects.toBe(abort);
  });
});

describe("decideRoute: o que a roteadora recebe", () => {
  it("uma chamada so, com as tres perguntas de sim ou nao no sistema e o estado do pedido na mensagem", async () => {
    const { port, complete } = scripted(() => answers("query"));
    await decideRoute(
      { message: "o que tenho amanha?", screen: { tab: "agenda" }, nowLocal: "sexta-feira, 12 de dezembro de 2026" },
      { complete: port, clock: ticking() },
    );
    expect(complete).toHaveBeenCalledTimes(1);
    const request = firstRequest(complete);
    for (const name of QUESTIONS) expect(request.system).toContain(`## ${name}`);
    expect(request.system).not.toContain("## schedule");
    expect(JSON.parse(request.prompt)).toEqual({
      message: "o que tenho amanha?",
      screen: { tab: "agenda" },
      now: "2026-12-12T12:00:00.000Z",
      nowLocal: "sexta-feira, 12 de dezembro de 2026",
    });
    expect(request.timeoutMs).toBe(8000);
  });

  it("a hora do pedido, quando dada, vale mais que a do relogio", async () => {
    const { port, complete } = scripted(() => answers());
    await decideRoute({ message: "x", askedAt: new Date("2026-01-02T03:04:05Z") }, { complete: port, clock: ticking() });
    const request = firstRequest(complete);
    expect(JSON.parse(request.prompt)).toMatchObject({ now: "2026-01-02T03:04:05.000Z", screen: null });
  });

  it("repassa o sinal de cancelamento a porta", async () => {
    const controller = new AbortController();
    const { port, complete } = scripted(() => answers());
    await decideRoute(input, { complete: port, clock: ticking(), signal: controller.signal });
    expect(firstRequest(complete).signal).toBe(controller.signal);
  });

  it("mede a latencia com o relogio injetado", async () => {
    const { port } = scripted(() => answers("write"));
    const decision = await decideRoute(input, { complete: port, clock: ticking(42) });
    expect(decision.latencyMs).toBe(42);
  });
});
