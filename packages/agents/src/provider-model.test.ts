import { afterEach, describe, expect, test, vi } from "vitest";
import { offeredProviders } from "./offered-providers";
import { resolveProviderModel } from "./provider-model";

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
      const responses: number[] = [];
      const resolved = await resolveProviderModel(
        { provider: provider.id, model: (models[0] as (typeof models)[number]).id },
        { apiKey: KEY, fetch: service.fetch, onResponse: (response) => { responses.push(response.status); } },
      );

      const answer = await resolved.streamFn(
        resolved.model,
        { messages: [{ role: "user", content: "oi", timestamp: Date.now() }] } as never,
        { maxTokens: 16, maxRetries: 0 },
      ).result();

      expect(service.sent.length, provider.id).toBeGreaterThanOrEqual(1);
      const [request] = service.sent as [Sent];
      expect(models.some((model) => request.url.startsWith(model.baseUrl)), `${provider.id}: ${request.url}`).toBe(true);
      const headers = [...request.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
      expect(headers, provider.id).toContain(KEY);
      expect(`${request.url}\n${headers}\n${request.body}`, provider.id).not.toContain(AMBIENT);
      expect(responses, provider.id).toContain(401);
      expect(answer.stopReason, provider.id).toBe("error");
    }
  }, 60_000);

  test("o provedor ou o modelo fora do catalogo e recusado sem chamar a rede", async () => {
    const sent = fakeService(200);
    await expect(resolveProviderModel({ provider: "azure", model: "x" }, { apiKey: KEY, fetch: sent.fetch })).rejects.toThrow(/not one the agent runtime offers/);
    await expect(resolveProviderModel({ provider: "anthropic", model: "nao-existe" }, { apiKey: KEY, fetch: sent.fetch })).rejects.toThrow(/not in the catalog/);
    expect(sent.sent).toEqual([]);
  });
});
