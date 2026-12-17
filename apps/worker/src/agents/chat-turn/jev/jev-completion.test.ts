import { ROUTING_CONFIG, ROUTING_SYSTEM_PROMPT, RoutingUnavailableError, roleResponseSchema, routingResponseSchema, routingWithRoleResponseSchema, decideRoute } from "@repo/routing";
import { describe, expect, it, vi } from "vitest";
import { createJevCompletion, JEV_ENDPOINT } from "./jev-completion";

/** O que o JEV devolve: uma resposta por pergunta, com a probabilidade de cada escolha. */
const jevBody = (answers: Record<string, { choice: string; yes: number }>, model = "jev-test") => ({
  model,
  answers: Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      { type: "choice", choice: answer.choice, confidence: 0.9, probabilities: { yes: answer.yes, no: 1 - answer.yes } },
    ]),
  ),
});

const STATE = { message: "o que tenho amanha?", screen: null, now: "2026-12-12T12:00:00.000Z", nowLocal: "sabado" };

const request = (overrides: Record<string, unknown> = {}) => ({
  system: ROUTING_SYSTEM_PROMPT,
  prompt: JSON.stringify(STATE),
  schema: routingResponseSchema,
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const allNo = () => jevBody({ query: { choice: "no", yes: 0.02 }, write: { choice: "no", yes: 0.03 }, config: { choice: "no", yes: 0.01 } });

describe("createJevCompletion", () => {
  it("chama o JEV como o cliente antigo: modelo jev-latest, o estado da mensagem e as tres perguntas do tipo choice", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse(allNo()));
    const complete = createJevCompletion({ apiKey: () => "chave", fetch: fetchMock as unknown as typeof fetch });

    await complete(request());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(JEV_ENDPOINT).toBe("https://api.typesafe.ai/v1/systemone");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ Authorization: "Bearer chave", "Content-Type": "application/json" });
    const body = JSON.parse(String(init?.body));
    expect(Object.keys(body).sort()).toEqual(["model", "questions", "state"]);
    expect(body.model).toBe("jev-latest");
    expect(body.state).toEqual(STATE);
    expect(Object.keys(body.questions)).toEqual(["query", "write", "config"]);
    for (const name of ["query", "write", "config"] as const) {
      expect(body.questions[name]).toEqual({ type: "choice", ...ROUTING_CONFIG.questions[name] });
    }
  });

  it("manda ao JEV so as perguntas que a chamada pede: as cinco numa chamada so, ou so web e code na segunda", async () => {
    const bodies: { questions: Record<string, unknown> }[] = [];
    const fetchMock = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const asked = Object.keys(bodies.at(-1)?.questions ?? {});
      return jsonResponse(jevBody(Object.fromEntries(asked.map((name) => [name, { choice: "no", yes: 0.02 }]))));
    }) as unknown as typeof fetch;
    const complete = createJevCompletion({ apiKey: () => "chave", fetch: fetchMock });

    await complete(request({ questions: ["query", "write", "config", "web", "code"], schema: routingWithRoleResponseSchema }));
    await complete(request({ questions: ["web", "code"], schema: roleResponseSchema }));

    expect(Object.keys(bodies[0]?.questions ?? {})).toEqual(["query", "write", "config", "web", "code"]);
    expect(Object.keys(bodies[1]?.questions ?? {})).toEqual(["web", "code"]);
    expect(bodies[1]?.questions.web).toEqual({ type: "choice", ...ROUTING_CONFIG.questions.web });
  });

  it("uma pergunta que o JEV nao conhece ou que falta na resposta e roteadora fora do ar, nao um palpite", async () => {
    const complete = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async () => jsonResponse(jevBody({ query: { choice: "no", yes: 0.02 } }))) as unknown as typeof fetch,
    });
    await expect(complete(request({ questions: ["query", "web"], schema: roleResponseSchema }))).rejects.toBeInstanceOf(RoutingUnavailableError);
  });

  it("devolve a probabilidade da escolha de cada pergunta e o modelo que o JEV informou", async () => {
    const complete = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async () => jsonResponse(jevBody({ query: { choice: "yes", yes: 0.97 }, write: { choice: "no", yes: 0.1 }, config: { choice: "no", yes: 0.02 } }, "jev-e2e"))) as typeof fetch,
    });

    const result = await complete(request());

    expect(result.model).toBe("jev-e2e");
    expect(result.value).toEqual({
      answers: {
        query: { choice: "yes", probability: 0.97 },
        write: { choice: "no", probability: 0.9 },
        config: { choice: "no", probability: 0.98 },
      },
    });
  });

  it("usa o orcamento de 8000 ms como limite da chamada e junta o signal de quem pediu", async () => {
    let seen: AbortSignal | null | undefined;
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const complete = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async (_url: string, init?: RequestInit) => {
        seen = init?.signal;
        return jsonResponse(allNo());
      }) as unknown as typeof fetch,
    });
    const caller = new AbortController();

    await complete(request({ timeoutMs: ROUTING_CONFIG.timeoutMs, signal: caller.signal }));

    expect(timeout).toHaveBeenCalledWith(8000);
    expect(seen?.aborted).toBe(false);
    caller.abort();
    expect(seen?.aborted).toBe(true);
    timeout.mockRestore();
  });

  it("sem chave nao chama a rede e diz no_api_key; a chave e lida a cada chamada", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(allNo()));
    let key: string | undefined;
    const complete = createJevCompletion({ apiKey: () => key, fetch: fetchMock as unknown as typeof fetch });

    await expect(complete(request())).rejects.toMatchObject({ reason: "no_api_key" });
    expect(fetchMock).not.toHaveBeenCalled();

    key = "depois";
    await complete(request());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["HTTP de erro", async () => jsonResponse({ error: "x" }, 503)],
    ["corpo que nao e JSON", async () => new Response("<html>", { status: 200 })],
    ["resposta fora do formato", async () => jsonResponse({ model: "jev", answers: { query: { type: "choice" } } })],
    ["rede fora do ar", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("%s vira RoutingUnavailableError provider", async (_name, respond) => {
    const complete = createJevCompletion({ apiKey: () => "chave", fetch: respond as unknown as typeof fetch });

    const error = await complete(request()).catch((caught) => caught);

    expect(error).toBeInstanceOf(RoutingUnavailableError);
    expect(error.reason).toBe("provider");
  });

  it("uma resposta sem uma das perguntas, ou com escolha que nao e yes/no, nao passa pelo schema", async () => {
    const missing = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async () => jsonResponse(jevBody({ query: { choice: "no", yes: 0.1 } }))) as unknown as typeof fetch,
    });

    await expect(missing(request())).rejects.toBeInstanceOf(Error);
  });

  it("o cancelamento de quem pediu sobe como esta, sem virar indisponibilidade", async () => {
    const caller = new AbortController();
    const complete = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch,
    });

    const pending = complete(request({ signal: caller.signal }));
    caller.abort(new Error("cancelado"));

    await expect(pending).rejects.toThrow("cancelado");
  });

  it("encaixa em decideRoute: um yes certo escolhe o destino e o modelo do JEV vai na decisao", async () => {
    const complete = createJevCompletion({
      apiKey: () => "chave",
      fetch: (async (_url: string, init?: RequestInit) => {
        // Como o JEV: responde as perguntas que recebeu, as cinco da chamada unica.
        const asked = Object.keys(JSON.parse(String(init?.body)).questions);
        const answers = Object.fromEntries(asked.map((name) => [name, name === "query" ? { choice: "yes", yes: 0.99 } : { choice: "no", yes: 0.01 }]));
        return jsonResponse(jevBody(answers, "jev-real"));
      }) as unknown as typeof fetch,
    });

    const decision = await decideRoute({ message: STATE.message }, { complete, clock: Date.now, withRole: true });

    expect(decision).toMatchObject({ destination: "query", source: "jev", model: "jev-real" });
    expect(decision.role).toBeUndefined();
  });

  it("encaixa em decideRoute: um pedido de pesquisa vai ao agente como researcher, na mesma chamada", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const asked = Object.keys(JSON.parse(String(init?.body)).questions);
      return jsonResponse(jevBody(Object.fromEntries(asked.map((name) => [name, name === "web" ? { choice: "yes", yes: 0.97 } : { choice: "no", yes: 0.01 }]))));
    });
    const complete = createJevCompletion({ apiKey: () => "chave", fetch: fetchMock as unknown as typeof fetch });

    const decision = await decideRoute({ message: "qual o preco do dolar hoje?" }, { complete, clock: Date.now, withRole: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decision).toMatchObject({ destination: "agent", source: "jev", role: "researcher", roleSource: "jev" });
  });

  it("encaixa em decideRoute, com as perguntas de papel numa segunda chamada: a do destino leva tres e a do papel, duas", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const asked = Object.keys(JSON.parse(String(init?.body)).questions);
      return jsonResponse(jevBody(Object.fromEntries(asked.map((name) => [name, name === "code" ? { choice: "yes", yes: 0.97 } : { choice: "no", yes: 0.01 }]))));
    });
    const complete = createJevCompletion({ apiKey: () => "chave", fetch: fetchMock as unknown as typeof fetch });

    const decision = await decideRoute({ message: "corrige o bug" }, { complete, clock: Date.now, withRole: true, roleQuestionsSeparateCall: true });

    const bodies = fetchMock.mock.calls.map(([, init]) => Object.keys(JSON.parse(String(init?.body)).questions));
    expect(bodies).toEqual([["query", "write", "config"], ["web", "code"]]);
    expect(decision).toMatchObject({ destination: "agent", role: "coder", roleSource: "jev" });
  });

  it("le o fetch global a cada chamada, para o que o ambiente troca depois (MSW, mocks) valer", async () => {
    const original = globalThis.fetch;
    const replaced = vi.fn(async () => jsonResponse(allNo()));
    const complete = createJevCompletion({ apiKey: () => "chave" });
    globalThis.fetch = replaced as unknown as typeof fetch;
    try {
      await complete(request());
    } finally {
      globalThis.fetch = original;
    }
    expect(replaced).toHaveBeenCalledTimes(1);
  });
});
