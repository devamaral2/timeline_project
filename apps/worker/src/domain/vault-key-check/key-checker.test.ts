import { VAULT_KEY_NAMES } from "@repo/contracts/vault";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createHttpKeyChecker } from "./key-checker";

const SECRET = "sk-sentinela-do-conferidor-0123456789";
const AI_MEMORY = "https://memoria.exemplo.test/mcp";

interface Sent {
  url: string;
  init: RequestInit;
}

function serve(answer: () => Response | Promise<Response>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return answer();
  });
  return sent;
}

const status = (code: number, headers?: Record<string, string>) => () => new Response(null, { status: code, headers });

afterEach(() => vi.unstubAllGlobals());

describe("a conferencia por HTTP", () => {
  test("cada nome da lista tem um endereco fixo, e a chave vai so no cabecalho", async () => {
    const sent = serve(status(200));
    const checker = createHttpKeyChecker({ aiMemoryUrl: AI_MEMORY });
    for (const name of VAULT_KEY_NAMES) expect(await checker.check(name, SECRET, "ana")).toBe("accepted");

    expect(sent.map((request) => `${request.init.method} ${request.url}`)).toEqual([
      "GET https://openrouter.ai/api/v1/key",
      "GET https://api.anthropic.com/v1/models?limit=1",
      "GET https://api.openai.com/v1/models",
      "GET https://backend.composio.dev/api/v3.1/connected_accounts?limit=1",
      "POST https://api.exa.ai/search",
      "GET https://api.firecrawl.dev/v2/team/credit-usage",
      "GET https://api.github.com/user",
      `POST ${AI_MEMORY}`,
    ]);
    for (const request of sent) {
      expect(Object.values(request.init.headers as Record<string, string>).join(" ")).toContain(SECRET);
      expect(request.url).not.toContain(SECRET);
      expect(String(request.init.body ?? "")).not.toContain(SECRET);
      expect(request.init.redirect).toBe("error");
      expect(request.init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  test.each([
    [401, "refused"],
    [403, "refused"],
    [429, "unreachable"],
    [500, "unreachable"],
    [503, "unreachable"],
    [400, "unreachable"],
  ])("um status %i e %s", async (code, expected) => {
    serve(status(code));
    expect(await createHttpKeyChecker().check("openai", SECRET, "ana")).toBe(expected);
  });

  test("no Exa, 400 e 402 provam que a chave passou", async () => {
    for (const code of [400, 402]) {
      serve(status(code));
      expect(await createHttpKeyChecker().check("exa", SECRET, "ana")).toBe("accepted");
    }
    serve(status(401));
    expect(await createHttpKeyChecker().check("exa", SECRET, "ana")).toBe("refused");
  });

  test("o 403 do limite de pedidos do GitHub nao e recusa", async () => {
    serve(status(403, { "x-ratelimit-remaining": "0" }));
    expect(await createHttpKeyChecker().check("github", SECRET, "ana")).toBe("unreachable");
  });

  test("uma falha de rede, que pode citar a chave, vira so 'sem resposta'", async () => {
    serve(() => {
      throw new TypeError(`Headers.append: "Bearer ${SECRET}" is an invalid header value.`);
    });
    expect(await createHttpKeyChecker().check("openai", SECRET, "ana")).toBe("unreachable");
  });

  test("sem o endereco do ai-memory, ou com um nome fora da lista, nada sai", async () => {
    const sent = serve(status(200));
    expect(await createHttpKeyChecker().check("ai-memory", SECRET, "ana")).toBe("unreachable");
    expect(await createHttpKeyChecker().check("toString", SECRET, "ana")).toBe("unreachable");
    expect(sent).toEqual([]);
  });
});

describe("um nome que nao e de servico e o id de um provedor do catalogo", () => {
  test("vai para a conferencia dos provedores, e um servico nunca vai", async () => {
    serve(status(200));
    const asked: string[] = [];
    const checker = createHttpKeyChecker({
      providers: async (name, value, userId) => {
        asked.push(`${name} ${value === SECRET} ${userId}`);
        return "refused";
      },
    });

    expect(await checker.check("groq", SECRET, "ana")).toBe("refused");
    expect(await checker.check("openai", SECRET, "ana")).toBe("accepted");
    expect(asked).toEqual(["groq true ana"]);
  });

  test("sem a conferencia dos provedores, ou se ela lanca, e 'sem resposta'", async () => {
    expect(await createHttpKeyChecker().check("groq", SECRET, "ana")).toBe("unreachable");
    const broken = createHttpKeyChecker({
      providers: async () => {
        throw new Error(SECRET);
      },
    });
    await expect(broken.check("groq", SECRET, "ana")).resolves.toBe("unreachable");
  });
});
