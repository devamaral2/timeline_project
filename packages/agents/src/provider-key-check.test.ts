import { afterEach, describe, expect, it, vi } from "vitest";
import { offeredProviders } from "./offered-providers";
import { checkProviderKey } from "./provider-key-check";

const KEY = "chave-do-vault-0123456789abcdef";
const AMBIENT = "sentinela-do-ambiente";

interface Sent {
  url: string;
  headers: Headers;
  body: string;
}

/** O servico de mentira: guarda o que o pi mandou e responde sempre o mesmo status. */
function fakeService(status: number, body = "{}") {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, headers: request.headers, body: await request.text() });
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  };
  return { sent, fetch };
}

/** Todas as variaveis que os provedores do pi leem do ambiente, perguntadas a ele, mais as que os SDKs leem sozinhos. */
async function providerVariables(): Promise<string[]> {
  // O pi so existe em ESM: carregado em tempo de execucao.
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all");
  const names = new Set([
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_FEDERATION_RULE_ID",
    "ANTHROPIC_ORGANIZATION_ID",
    "ANTHROPIC_IDENTITY_TOKEN_FILE",
    "ANTHROPIC_SERVICE_ACCOUNT_ID",
    "ANTHROPIC_WORKSPACE_ID",
    "ANTHROPIC_BASE_URL",
    "OPENAI_BASE_URL",
    "OPENAI_ORG_ID",
    "OPENAI_PROJECT_ID",
    "GOOGLE_API_KEY",
  ]);
  for (const provider of builtinProviders()) {
    await provider.auth.apiKey
      ?.resolve({
        signal: new AbortController().signal,
        ctx: {
          env: async (name) => {
            names.add(name);
            return undefined;
          },
          fileExists: async () => false,
        },
      })
      ?.catch(() => undefined);
  }
  return [...names];
}

afterEach(() => vi.unstubAllEnvs());

describe("checkProviderKey", () => {
  it("chama o endereco do pi so com a chave do vault, mesmo com as variaveis de provedores no ambiente", async () => {
    const variables = await providerVariables();
    expect(variables).toContain("ANTHROPIC_API_KEY");
    expect(variables).toContain("GROQ_API_KEY");
    for (const name of variables) vi.stubEnv(name, name.endsWith("_URL") ? `https://${AMBIENT}.test` : AMBIENT);

    for (const { provider, models } of await offeredProviders()) {
      const service = fakeService(401);

      expect(await checkProviderKey(provider.id, KEY, { fetch: service.fetch }), provider.id).toBe("refused");

      expect(service.sent.length, `${provider.id}: uma chamada, sem nova tentativa`).toBe(1);
      const [request] = service.sent as [Sent];
      expect(models.some((model) => request.url.startsWith(model.baseUrl)), `${provider.id}: ${request.url}`).toBe(true);
      const headers = [...request.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
      expect(headers, provider.id).toContain(KEY);
      expect(`${request.url}\n${headers}\n${request.body}`, provider.id).not.toContain(AMBIENT);
      expect(request.url, provider.id).not.toContain(KEY);
      expect(request.body, provider.id).not.toContain(KEY);
    }
  }, 60_000);

  it.each([
    [200, "accepted"],
    [401, "refused"],
    [403, "refused"],
    [402, "accepted"],
    [400, "unreachable"],
    [404, "unreachable"],
    [429, "unreachable"],
    [500, "unreachable"],
  ])("um status %i e %s", async (status, expected) => {
    expect(await checkProviderKey("groq", KEY, { fetch: fakeService(status).fetch })).toBe(expected);
  });

  it("o Google recusa uma chave errada com 400: o motivo dele vale como recusa", async () => {
    const body = JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } });

    expect(await checkProviderKey("google", KEY, { fetch: fakeService(400, body).fetch })).toBe("refused");
    expect(await checkProviderKey("groq", KEY, { fetch: fakeService(400, body).fetch })).toBe("unreachable");
  });

  it("uma falha de rede, que pode citar a chave, vira so 'sem resposta'", async () => {
    const fetch = async () => {
      throw new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`);
    };

    await expect(checkProviderKey("groq", KEY, { fetch })).resolves.toBe("unreachable");
  });

  it.each(["opencode-go", "opencode"])("o %s recebe um id de sessao e o nome do app: sem a sessao ele recusa antes de olhar a chave", async (id) => {
    const service = fakeService(200);

    await checkProviderKey(id, KEY, { fetch: service.fetch });

    const [request] = service.sent as [Sent];
    expect(request.headers.get("x-opencode-session")).toBeTruthy();
    expect(request.headers.get("user-agent")).toBe("braid/1.0");
  });

  it("um provedor que nao e oferecido nao e chamado", async () => {
    for (const id of ["azure", "openai-codex", "composio", "nenhum"]) {
      const service = fakeService(200);
      expect(await checkProviderKey(id, KEY, { fetch: service.fetch }), id).toBe("unreachable");
      expect(service.sent).toEqual([]);
    }
  });
});
