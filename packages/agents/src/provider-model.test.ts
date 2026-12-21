import { afterEach, describe, expect, it, test, vi } from "vitest";
import { offeredProviders } from "./offered-providers";
import { resolveFreeModel, resolveProviderModel } from "./provider-model";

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
