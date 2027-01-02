import { afterEach, describe, expect, it, test, vi } from "vitest";
import { offeredProviders } from "./offered-providers";
import { MAX_REPLY_TOKENS, resolveFreeModel, resolveProviderModel } from "./provider-model";

const KEY = "chave-do-vault-0123456789abcdef";
const AMBIENT = "sentinela-do-ambiente";

interface Sent {
  url: string;
  headers: Headers;
  body: string;
}

function fakeService(status: number) {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, headers: request.headers, body: await request.text() });
    return new Response("{}", { status, headers: { "content-type": "application/json" } });
  };
  return { sent, fetch };
}

afterEach(() => vi.unstubAllEnvs());

describe("resolveProviderModel", () => {
  test("todo modelo do OpenCode Go leva a sessao da conversa ou, sem conversa, uma so da resolucao", async () => {
    const go = (await offeredProviders()).find((item) => item.provider.id === "opencode-go");
    for (const { id } of go?.models ?? []) {
      const service = fakeService(401);
      const resolved = await resolveProviderModel({ provider: "opencode-go", model: id }, { apiKey: KEY, fetch: service.fetch });
      const ask = async (sessionId?: string) => {
        const context = { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never;
        await (await resolved.streamFn(resolved.model, context, { maxTokens: 16, maxRetries: 0, ...(sessionId ? { sessionId } : {}) })).result();
        return service.sent.at(-1)?.headers;
      };

      const [first, second, conversation] = [await ask(), await ask(), await ask("conversa-1")];

      expect(first?.get("x-opencode-session"), id).toBeTruthy();
      expect(second?.get("x-opencode-session"), id).toBe(first?.get("x-opencode-session"));
      expect(conversation?.get("x-opencode-session"), id).toBe("conversa-1");
      expect(first?.get("user-agent"), id).toBe("braid/1.0");
    }
    expect(go?.models.length).toBeGreaterThan(0);
  });

  test("a chave do vault vai explicita e nada do ambiente e usado, para todo provedor oferecido", async () => {
    const variables = [
      "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
      "GROQ_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "MISTRAL_API_KEY", "XAI_API_KEY",
      "OPENAI_ORG_ID", "OPENAI_PROJECT_ID", "ANTHROPIC_ORGANIZATION_ID", "ANTHROPIC_AUTH_TOKEN",
      "OPENAI_BASE_URL", "ANTHROPIC_BASE_URL",
    ];
    for (const name of variables) vi.stubEnv(name, name.endsWith("_URL") ? `https://${AMBIENT}.test` : AMBIENT);

    for (const { provider, models } of await offeredProviders()) {
      const service = fakeService(401);
      let refusals = 0;
      const resolved = await resolveProviderModel(
        { provider: provider.id, model: (models[0] as (typeof models)[number]).id },
        { apiKey: KEY, fetch: service.fetch, onKeyRefused: () => { refusals += 1; } },
      );

      const stream = await resolved.streamFn(
        resolved.model,
        { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never,
        { maxTokens: 16, maxRetries: 0 },
      );
      const answer = await stream.result();

      expect(service.sent.length, provider.id).toBeGreaterThanOrEqual(1);
      const [request] = service.sent as [Sent];
      expect(models.some((model) => request.url.startsWith(model.baseUrl)), `${provider.id}: ${request.url}`).toBe(true);
      const headers = [...request.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
      expect(headers, provider.id).toContain(KEY);
      expect(`${request.url}\n${headers}\n${request.body}`, provider.id).not.toContain(AMBIENT);
      expect(refusals, provider.id).toBeGreaterThanOrEqual(1);
      expect(answer.stopReason, provider.id).toBe("error");
    }
  }, 60_000);

  test.each([
    ["google", 400, '{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}', 1],
    ["google", 400, '{"error":{"code":400,"message":"pedido torto","status":"INVALID_ARGUMENT"}}', 0],
    ["google", 403, "{}", 0],
    ["groq", 400, '{"error":{"message":"API_KEY_INVALID"}}', 0],
    ["groq", 429, "{}", 0],
  ])("a recusa da chave em %s com %i", async (providerId, status, body, expected) => {
    const found = (await offeredProviders()).find((item) => item.provider.id === providerId);
    let refusals = 0;
    const resolved = await resolveProviderModel(
      { provider: providerId, model: found?.models[0]?.id ?? "" },
      {
        apiKey: KEY,
        fetch: async () => new Response(body, { status, headers: { "content-type": "application/json" } }),
        onKeyRefused: () => { refusals += 1; },
      },
    );

    const stream = await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxTokens: 16, maxRetries: 0 });
    await stream.result();

    expect(Math.min(refusals, 1)).toBe(expected);
  }, 30_000);

  test.each([
    ["openrouter", 402, '{"error":{"message":"This request requires more credits"}}', 1],
    ["openai", 429, '{"error":{"code":"insufficient_quota"}}', 1],
    ["anthropic", 400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}', 1],
    ["openai", 429, '{"error":{"code":"rate_limit_exceeded"}}', 0],
    ["anthropic", 400, '{"error":{"message":"pedido torto"}}', 0],
  ])("a falta de credito em %s com %i", async (providerId, status, body, expected) => {
    const found = (await offeredProviders()).find((item) => item.provider.id === providerId);
    let noCredit = 0;
    let refusals = 0;
    const resolved = await resolveProviderModel(
      { provider: providerId, model: found?.models[0]?.id ?? "" },
      {
        apiKey: KEY,
        fetch: async () => new Response(body, { status, headers: { "content-type": "application/json" } }),
        onKeyRefused: () => { refusals += 1; },
        onNoCredit: () => { noCredit += 1; },
      },
    );

    const stream = await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxRetries: 0 });
    await stream.result();

    expect(Math.min(noCredit, 1)).toBe(expected);
    expect(refusals).toBe(0);
  }, 30_000);

  test("o pedido nunca pede mais que o teto de tokens da resposta, mesmo num modelo que aceita quase 1 milhao", async () => {
    const openrouter = (await offeredProviders()).find((item) => item.provider.id === "openrouter");
    const big = openrouter?.models.find((model) => model.maxTokens > 500_000 && model.api === "openai-completions");
    if (!big) throw new Error("o catalogo nao tem mais um modelo com esse maximo");
    const service = fakeService(402);
    const resolved = await resolveProviderModel({ provider: "openrouter", model: big.id }, { apiKey: KEY, fetch: service.fetch });

    const stream = await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxRetries: 0 });
    await stream.result();

    const body = JSON.parse((service.sent[0] as Sent).body) as { max_tokens?: number; max_completion_tokens?: number };
    expect(body.max_tokens ?? body.max_completion_tokens).toBe(MAX_REPLY_TOKENS);
  });

  describe("sem coleta de dados, no OpenRouter", () => {
    const NO_PROVIDER = '{"error":{"message":"No endpoints found matching your data policy (Paid model training).","code":404}}';
    const ask = async (selection: Parameters<typeof resolveProviderModel>[0], options: Partial<Parameters<typeof resolveProviderModel>[1]>) => {
      const resolved = await resolveProviderModel(selection, { apiKey: KEY, ...options });
      const context = { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never;
      await (await resolved.streamFn(resolved.model, context, { maxRetries: 0 })).result();
    };

    // Os modelos da Anthropic saem por `/messages`, e os outros por `/chat/completions`.
    test.each([
      ["z-ai/glm-5.3", "/chat/completions"],
      ["anthropic/claude-sonnet-5.5", "/messages"],
    ])("%s leva a exigencia quando a pessoa pediu, e nada quando nao", async (model, path) => {
      const service = fakeService(402);
      await ask({ provider: "openrouter", model, noDataCollection: true }, { fetch: service.fetch });
      await ask({ provider: "openrouter", model }, { fetch: service.fetch });

      const [asked, plain] = service.sent.map((request) => JSON.parse(request.body) as Record<string, unknown>);
      expect(service.sent[0]?.url).toContain(path);
      expect(asked).toMatchObject({ model, provider: { data_collection: "deny" } });
      expect(asked?.messages).toEqual(plain?.messages);
      expect(plain).not.toHaveProperty("provider");
    }, 30_000);

    test("a falta de um provedor que atenda e avisada; outro 404, ou sem a exigencia, nao", async () => {
      let refused = 0;
      const answer = (body: string) => ({
        fetch: async () => new Response(body, { status: 404, headers: { "content-type": "application/json" } }),
        onDataPolicy: () => { refused += 1; },
      });
      const choice = { provider: "openrouter", model: "z-ai/glm-5.3" };

      await ask({ ...choice, noDataCollection: true }, answer('{"error":{"message":"No endpoints found that support tool use","code":404}}'));
      await ask(choice, answer(NO_PROVIDER));
      expect(refused).toBe(0);
      await ask({ ...choice, noDataCollection: true }, answer(NO_PROVIDER));
      expect(refused).toBe(1);
    }, 30_000);

    test("num provedor que nao deixa exigir, falha sem chamar a rede", async () => {
      const service = fakeService(200);
      await expect(ask({ provider: "groq", model: "openai/gpt-oss-120b", noDataCollection: true }, { fetch: service.fetch })).rejects.toThrow(/data collection/);
      expect(service.sent).toEqual([]);
    });
  });

  test("o provedor ou o modelo fora do catalogo e recusado sem chamar a rede", async () => {
    const sent = fakeService(200);
    await expect(resolveProviderModel({ provider: "azure", model: "x" }, { apiKey: KEY, fetch: sent.fetch })).rejects.toThrow(/not one the agent runtime offers/);
    await expect(resolveProviderModel({ provider: "anthropic", model: "nao-existe" }, { apiKey: KEY, fetch: sent.fetch })).rejects.toThrow(/not in the catalog/);
    expect(sent.sent).toEqual([]);
  });
});

describe("resolveFreeModel (uso gratis, spec #436)", () => {
  it.each([
    ["o modelo gratis do catalogo", "~deepseek/deepseek-flash-latest"],
    ["um modelo que o catalogo do pi nao tem", "casa/modelo-novo"],
  ])("%s vai ao OpenRouter com a chave do app, so em provedor sem coleta de dados e com retencao zero", async (_name, model) => {
    vi.stubEnv("OPENROUTER_API_KEY", AMBIENT);
    const service = fakeService(401);
    const resolved = await resolveFreeModel(model, { apiKey: KEY, fetch: service.fetch });

    const stream = await resolved.streamFn(resolved.model, { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never, { maxTokens: 16, maxRetries: 0 });
    await stream.result();

    const [request] = service.sent as [Sent];
    expect(request.url.startsWith("https://openrouter.ai/api/v1")).toBe(true);
    expect([...request.headers.values()].join(" ")).toContain(KEY);
    expect(`${[...request.headers.values()].join(" ")} ${request.body}`).not.toContain(AMBIENT);
    expect(JSON.parse(request.body)).toMatchObject({ model, provider: { data_collection: "deny", zdr: true } });
  });
});
