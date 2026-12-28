import { describe, expect, it } from "vitest";
import { CUSTOM_REASONING_EFFORTS, type CustomProvider, personCatalog } from "./custom-provider";
import { customOfferedProvider } from "./custom-provider-pi";
import { effortsFromThinkingLevels } from "./model-catalog";
import { decideModel, providerKeyStates, readModelState } from "./model-decision";
import { offeredProviders } from "./offered-providers";
import { loadPi, type Model } from "./pi";
import { checkProviderKey } from "./provider-key-check";
import { resolveProviderModel } from "./provider-model";
import { routerModelProblem } from "./router-model";

const KEY = "chave-do-vault-0123456789abcdef";

const model = (id: string, changes: Partial<CustomProvider["models"][number]> = {}): CustomProvider["models"][number] => ({
  id, name: id, reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384, ...changes,
});
/** O provedor do pedido do dono, como o `models.json` do pi o descreve. */
const tadeu = (changes: Partial<CustomProvider> = {}): CustomProvider => ({
  id: "custom-tadeu-models-1a2b3c4d5e", name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true,
  models: [model("meta-muse-glimmer", { name: "Meta Muse Glimmer" }), model("pensa", { reasoning: true })], ...changes,
});

const CATALOG = [
  { id: "openrouter", name: "OpenRouter", defaultModel: "a/b", models: [{ id: "a/b", name: "B", efforts: [] }] },
  { id: "xai", name: "xAI", defaultModel: "grok", models: [{ id: "grok", name: "Grok", efforts: [] }] },
];

interface Sent {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeService(status: number, body = "{}", type = "application/json") {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, headers: request.headers, body: (await request.json()) as Record<string, unknown> });
    return new Response(body, { status, headers: { "content-type": type } });
  };
  return { sent, fetch };
}

const sse = (...events: unknown[]) => `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;

describe("o catalogo da pessoa", () => {
  it("junta as APIs dela ao publicado, em ordem de nome, e o primeiro modelo e o padrao", () => {
    const catalog = personCatalog(CATALOG, [tadeu()]);

    expect(catalog?.map((provider) => provider.id)).toEqual(["openrouter", "custom-tadeu-models-1a2b3c4d5e", "xai"]);
    expect(catalog?.[1]).toEqual({
      id: "custom-tadeu-models-1a2b3c4d5e", name: "Tadeu Models", defaultModel: "meta-muse-glimmer",
      models: [{ id: "meta-muse-glimmer", name: "Meta Muse Glimmer", efforts: [] }, { id: "pensa", name: "pensa", efforts: [...CUSTOM_REASONING_EFFORTS] }],
    });
    expect(personCatalog(undefined, [tadeu()])).toBeUndefined();
  });

  it("uma API com o id de um provedor do catalogo nao o substitui", () => {
    expect(personCatalog(CATALOG, [tadeu({ id: "xai" })])).toEqual(CATALOG);
  });

  it("a primeira chave aceita vira o padrao, e o modelo sai com a chave da pessoa", async () => {
    let saved: unknown;
    const { id } = tadeu();
    const state = await readModelState(
      {
        catalog: async () => personCatalog(CATALOG, [tadeu()]),
        keys: async () => [{ name: id, slot: "current", status: "valid", savedAt: new Date(0), checkedAt: new Date(0) }],
        preferences: { get: async () => undefined, setIfAbsent: async (_userId, choice) => { saved = choice; return choice; } },
      },
      "ana",
    );

    expect(saved).toEqual({ provider: id, model: "meta-muse-glimmer", effort: "medium" });
    expect(decideModel({ ...state, free: { model: "gratis" } })).toMatchObject({ ok: true, source: "default", credential: { owner: "person", provider: id } });
  });

  it("o Roteador e o Verificador continuam so com o OpenRouter", () => {
    const catalog = personCatalog(CATALOG, [tadeu()]) ?? [];
    const states = providerKeyStates(catalog, [{ name: tadeu().id, slot: "current", status: "valid", savedAt: new Date(0), checkedAt: null }]);

    expect(routerModelProblem({ provider: tadeu().id, model: "meta-muse-glimmer" }, { ...states, catalog })).toMatchObject({ code: "model_privacy_unsupported" });
  });
});

describe("uma API personalizada no pi", () => {
  it("os niveis de esforco sao os que o pi da a um modelo que raciocina", async () => {
    const pi = await loadPi();
    const { models } = await customOfferedProvider(tadeu());

    expect(models.map((item) => effortsFromThinkingLevels(pi.ai.getSupportedThinkingLevels(item)))).toEqual([[], [...CUSTOM_REASONING_EFFORTS]]);
  });

  it("nenhum provedor do pi usa o prefixo das APIs personalizadas", async () => {
    expect((await offeredProviders()).filter(({ provider }) => provider.id.startsWith("custom-"))).toEqual([]);
  });

  it("conversa pelo endereco e pelo modelo cadastrados e devolve o texto", async () => {
    const service = fakeService(200, sse(
      { id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "ola" }, finish_reason: null }] },
      { id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
    ), "text/event-stream");
    const resolved = await resolveProviderModel({ provider: tadeu().id, model: "meta-muse-glimmer" }, { apiKey: KEY, custom: tadeu(), fetch: service.fetch });

    const stream = await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxRetries: 0 });
    const answer = await stream.result();

    expect(answer.content).toEqual([expect.objectContaining({ type: "text", text: "ola" })]);
    expect(service.sent[0]).toMatchObject({ url: "https://models.exemplo.com/v1/chat/completions", body: { model: "meta-muse-glimmer" } });
    expect(service.sent[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(service.sent[0]?.headers.get("user-agent")).toBe("braid/1.0");
  });

  it("pede a resposta maxima do cadastro, tambem acima do teto dos provedores do catalogo", async () => {
    const service = fakeService(503);
    const custom = tadeu({ models: [model("grande", { contextWindow: 1_000_000, maxTokens: 200_000 })] });
    const resolved = await resolveProviderModel({ provider: custom.id, model: "grande" }, { apiKey: KEY, custom, fetch: service.fetch });
    await (await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxRetries: 0 })).result();

    const body = service.sent[0]?.body as Record<string, unknown>;
    expect(body.max_tokens ?? body.max_completion_tokens).toBe(200_000);
  });

  it.each([
    ["openai-completions", "/chat/completions", true, `Bearer ${KEY}`, null],
    ["openai-completions", "/chat/completions", false, `Bearer ${KEY}`, null],
    ["openai-responses", "/responses", true, `Bearer ${KEY}`, null],
    ["anthropic-messages", "/v1/messages", false, null, KEY],
    ["anthropic-messages", "/v1/messages", true, `Bearer ${KEY}`, KEY],
  ] as const)("%s confere a chave em %s (authHeader: %s)", async (api, path, authHeader, authorization, apiKeyHeader) => {
    const service = fakeService(401);
    const custom = tadeu({ api, authHeader, baseUrl: "https://models.exemplo.com" });

    expect(await checkProviderKey(custom.id, KEY, { custom, fetch: service.fetch })).toBe("refused");

    expect(service.sent).toHaveLength(1);
    expect(service.sent[0]?.url.split("?")[0]).toBe(`https://models.exemplo.com${path}`);
    expect(service.sent[0]?.body).toMatchObject({ model: "meta-muse-glimmer" });
    expect(service.sent[0]?.headers.get("authorization")).toBe(authorization);
    expect(service.sent[0]?.headers.get("x-api-key")).toBe(apiKeyHeader);
  });

  it.each([
    ["a resposta de um modelo", 200, "ok", "accepted"],
    ["uma pagina no lugar da resposta", 200, "<html>ola</html>", "unusable"],
    ["um endereco ou modelo que nao existe", 404, "{}", "unusable"],
    ["um pedido que o servico nao entende", 400, "{}", "unusable"],
    ["a conta sem credito", 402, "{}", "accepted"],
    ["o limite de pedidos", 429, "{}", "unreachable"],
    ["o servico fora do ar", 503, "{}", "unreachable"],
  ])("na conferencia, %s (%i) e %s", async (_what, status, body, expected) => {
    const answer = sse({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "length" }] });
    const service = body === "ok" ? fakeService(status, answer, "text/event-stream") : fakeService(status, body);

    expect(await checkProviderKey(tadeu().id, KEY, { custom: tadeu(), fetch: service.fetch })).toBe(expected);
  });

  it("sem o cadastro, o id nao leva a lugar nenhum", async () => {
    const service = fakeService(200);

    expect(await checkProviderKey(tadeu().id, KEY, { fetch: service.fetch })).toBe("unreachable");
    await expect(resolveProviderModel({ provider: tadeu().id, model: "meta-muse-glimmer" }, { apiKey: KEY, fetch: service.fetch })).rejects.toThrow(/not one the agent runtime offers/);
    await expect(resolveProviderModel({ provider: "xai", model: "grok" }, { apiKey: KEY, custom: tadeu(), fetch: service.fetch })).rejects.toThrow(/not one the agent runtime offers/);
    expect(service.sent).toEqual([]);
  });

  it("o login da assinatura do Claude nao sai daqui (ADR 0072)", async () => {
    const service = fakeService(200);
    const login = "sk-ant-oat01-0123456789abcdef";
    const custom = tadeu({ api: "anthropic-messages", baseUrl: "https://api.anthropic.com" });
    let refusals = 0;

    expect(await checkProviderKey(custom.id, login, { custom, fetch: service.fetch })).toBe("refused");
    const resolved = await resolveProviderModel({ provider: custom.id, model: "meta-muse-glimmer" }, { apiKey: login, custom, fetch: service.fetch, onKeyRefused: () => { refusals += 1; } });
    const answer = await (await resolved.streamFn(resolved.model as Model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxRetries: 0 })).result();

    expect(answer.stopReason).toBe("error");
    expect(refusals).toBeGreaterThanOrEqual(1);
    expect(service.sent).toEqual([]);
  });
});
