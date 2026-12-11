import { describe, expect, test, vi } from "vitest";
import { getServerEnv } from "../../config/env";
import type { ClaudeCodeStatus } from "../../infrastructure/claude-code/claude-code-probe";
import { CatalogModelLists, enabledProviders, modelModeEnabled, modelOptions, providerKeys, selectionProblem } from "./model-catalog";

const env = (keys: Record<string, string>) => getServerEnv({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", OPENROUTER_API_KEY: "", OPENCODE_GO_API_KEY: "", ...keys });

const ROUTER_MODELS = {
  data: [
    { id: "x-ai/grok-4.7", name: "SpaceXAI: Grok 4.7", supported_parameters: ["tools", "reasoning"] },
    { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5", supported_parameters: ["tools"] },
    { id: "anthropic/claude-sonnet-5.5:batch", name: "Anthropic: Claude Sonnet 5.5 (batch)", supported_parameters: ["tools"] },
    { id: "google/gemini-omni-1.2-flash", name: "Google: Gemini Omni 1.2 Flash", supported_parameters: ["reasoning"] },
  ],
};

function routerLists(reply: () => Promise<Response>) {
  let now = 0;
  const request = vi.fn(reply);
  const lists = new CatalogModelLists(request as unknown as typeof fetch, () => now);
  return { lists, request, advance: (ms: number) => { now += ms; } };
}

const ok = () => Promise.resolve(new Response(JSON.stringify(ROUTER_MODELS)));

describe("o catalogo do modo modelo", () => {
  test("so os provedores com chave entram, na ordem do seletor; o padrao e o de sempre (Anthropic, OpenAI, OpenRouter)", async () => {
    const only = env({ OPENROUTER_API_KEY: "or", OPENAI_API_KEY: "oa" });
    expect(enabledProviders(only)).toEqual(["openrouter", "openai"]);
    const options = await modelOptions(only, routerLists(ok).lists);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["openrouter", "openai"]);
    expect(options?.efforts).toEqual(["low", "medium", "high", "max"]);
    expect(options?.default).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "medium" });
    for (const provider of options?.providers ?? []) {
      expect(provider.models.map((model) => model.id)).toContain(provider.defaultModel);
    }
  });

  test("na Anthropic o padrao, antes de alguem escolher um modelo, e o Haiku", async () => {
    const options = await modelOptions(env({ ANTHROPIC_API_KEY: "sk" }), routerLists(ok).lists);
    expect(options?.default).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
    expect(options?.providers[0]?.defaultModel).toBe("claude-haiku-5-5");
  });

  test("sem nenhuma chave o modo nao existe", async () => {
    const none = env({});
    expect(modelModeEnabled(none)).toBe(false);
    expect(await modelOptions(none, routerLists(ok).lists)).toBeUndefined();
  });

  test("a Anthropic e a OpenAI aceitam so a lista curada", async () => {
    const both = env({ ANTHROPIC_API_KEY: "sk" });
    const { lists } = routerLists(ok);
    expect(await selectionProblem({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" }, both, lists)).toBeUndefined();
    expect(await selectionProblem({ provider: "openai", model: "gpt-6.2-sol", effort: "high" }, both, lists)).toContain("não está ligado");
    expect(await selectionProblem({ provider: "anthropic", model: "claude-opus-1", effort: "high" }, both, lists)).toContain("não está na lista");
  });
});

describe("o OpenCode Go (ADR 0038)", () => {
  const goKeys = { OPENCODE_GO_API_KEY: "go-test" };

  test("a chave liga o provedor opencode_go, e a chave vai sob o id do contrato", () => {
    expect(providerKeys(env(goKeys))).toEqual({ opencode_go: "go-test" });
    expect(enabledProviders(env(goKeys))).toEqual(["opencode_go"]);
    expect(enabledProviders(env({}))).toEqual([]);
  });

  test("o seletor mostra a ordem Anthropic, Claude, OpenRouter, OpenCode Go e OpenAI; o padrao nao muda de lugar", async () => {
    const all = env({
      ...goKeys, ANTHROPIC_API_KEY: "sk", OPENAI_API_KEY: "oa", OPENROUTER_API_KEY: "or",
      NODE_ENV: "development", MCP_OWNER_USER_ID: "dono",
    });
    const claude = new CatalogModelLists(ok as unknown as typeof fetch, () => 0, {
      status: async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão" }], commands: [] }),
    });
    const options = await modelOptions(all, claude);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["anthropic", "claude_code", "openrouter", "opencode_go", "openai"]);
    expect(options?.default.provider).toBe("anthropic");

    // Sem a Anthropic, o Claude Code da assinatura (segundo no seletor) continua fora do padrao.
    const noAnthropic = env({ ...goKeys, OPENROUTER_API_KEY: "or", NODE_ENV: "development", MCP_OWNER_USER_ID: "dono" });
    const second = await modelOptions(noAnthropic, claude);
    expect(second?.providers.map((provider) => provider.id)).toEqual(["claude_code", "openrouter", "opencode_go"]);
    expect(second?.default.provider).toBe("openrouter");
    expect((await modelOptions(env({ ...goKeys, OPENAI_API_KEY: "oa" }), routerLists(ok).lists))?.default.provider).toBe("openai");
  });

  test("a lista e curta e fechada, com DeepSeek V4.1 Flash como padrao", async () => {
    const options = await modelOptions(env(goKeys), routerLists(ok).lists);
    const provider = options?.providers[0];
    expect(provider).toMatchObject({ id: "opencode_go", name: "OpenCode Go", defaultModel: "deepseek-v4.1-flash" });
    expect(provider?.models.map((model) => model.id)).toEqual([
      "deepseek-v4.1-flash", "deepseek-v4-pro", "glm-5.4", "kimi-k3.1-pro", "qwen4-max", "minimax-m3.1-flash",
    ]);
    expect(options?.default).toEqual({ provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "medium" });
    expect(await selectionProblem({ provider: "opencode_go", model: "glm-5.4", effort: "low" }, env(goKeys), routerLists(ok).lists)).toBeUndefined();
    expect(await selectionProblem({ provider: "opencode_go", model: "gpt-6-luna", effort: "low" }, env(goKeys), routerLists(ok).lists)).toContain("não está na lista de OpenCode Go");
    expect(await selectionProblem({ provider: "opencode_go", model: "glm-5.4", effort: "low" }, env({}), routerLists(ok).lists)).toContain("não está ligado");
  });
});

describe("a lista do OpenRouter", () => {
  test("vem da API dele: so os modelos com ferramentas, sem as variantes batch, em ordem alfabetica, por uma hora", async () => {
    const { lists, request, advance } = routerLists(ok);
    const models = await lists.models("openrouter");
    expect(models).toEqual([
      { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5" },
      { id: "x-ai/grok-4.7", name: "SpaceXAI: Grok 4.7" },
    ]);
    await lists.models("openrouter");
    expect(request).toHaveBeenCalledTimes(1);
    advance(60 * 60 * 1000 + 1);
    await lists.models("openrouter");
    expect(request).toHaveBeenCalledTimes(2);
  });

  test("qualquer modelo da lista dele vale no pedido; o padrao e o curado quando existe, senao o primeiro", async () => {
    const router = env({ OPENROUTER_API_KEY: "or" });
    const { lists } = routerLists(ok);
    expect(await selectionProblem({ provider: "openrouter", model: "anthropic/claude-sonnet-5.5", effort: "max" }, router, lists)).toBeUndefined();
    expect(await selectionProblem({ provider: "openrouter", model: "google/gemini-omni-1.2-flash", effort: "max" }, router, lists)).toContain("não está na lista");
    expect((await modelOptions(router, lists))?.default.model).toBe("anthropic/claude-sonnet-5.5");
  });

  test("fora do ar, vale a lista curada e a consulta volta em um minuto", async () => {
    const { lists, request, advance } = routerLists(() => Promise.resolve(new Response("erro", { status: 503 })));
    const models = await lists.models("openrouter");
    expect(models.map((model) => model.id)).toContain("google/gemini-4-neon");
    advance(61 * 1000);
    await lists.models("openrouter");
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("o Claude Code da assinatura (ADR 0037)", () => {
  const dev = (keys: Record<string, string> = {}) => env({ NODE_ENV: "development", MCP_OWNER_USER_ID: "dono", ...keys });
  const claudeLists = (status: ClaudeCodeStatus) =>
    new CatalogModelLists(ok as unknown as typeof fetch, () => 0, { status: async () => status });
  const SUBSCRIBED: ClaudeCodeStatus = {
    available: true,
    subscription: "max",
    models: [{ id: "default", name: "Padrão do Claude Code" }, { id: "opus", name: "Opus" }],
    commands: [],
  };

  test("em desenvolvimento entra por ultimo no seletor, com os modelos que o claude anuncia; sem chave, e o padrao", async () => {
    const options = await modelOptions(dev({ ANTHROPIC_API_KEY: "sk" }), claudeLists(SUBSCRIBED));
    expect(options?.providers.map((provider) => provider.id)).toEqual(["anthropic", "claude_code"]);
    expect(options?.providers[1]).toEqual({ id: "claude_code", name: "Claude (assinatura)", defaultModel: "default", models: SUBSCRIBED.models });
    expect(options?.default.provider).toBe("anthropic");

    const alone = await modelOptions(dev(), claudeLists(SUBSCRIBED));
    expect(alone?.default).toEqual({ provider: "claude_code", model: "default", effort: "medium" });
    expect(await selectionProblem({ provider: "claude_code", model: "opus", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toBeUndefined();
    expect(await selectionProblem({ provider: "claude_code", model: "gpt", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toContain("não está na lista");
  });

  test("sem login na assinatura ele sai do seletor e a escolha dele nao vale", async () => {
    const off = claudeLists({ available: false, reason: "sem login" });
    const options = await modelOptions(dev({ ANTHROPIC_API_KEY: "sk" }), off);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["anthropic"]);
    expect(await modelOptions(dev(), off)).toBeUndefined();
    expect(await selectionProblem({ provider: "claude_code", model: "default", effort: "high" }, dev(), off)).toContain("não está ligado");
  });

  test("fora de desenvolvimento nao existe, a nao ser que BRAID_CLAUDE_CODE o ligue", async () => {
    expect(enabledProviders(env({ ANTHROPIC_API_KEY: "sk" }))).toEqual(["anthropic"]);
    expect(enabledProviders(env({ BRAID_CLAUDE_CODE: "on", MCP_OWNER_USER_ID: "dono" }))).toEqual(["claude_code"]);
    expect(enabledProviders(dev({ BRAID_CLAUDE_CODE: "off" }))).toEqual([]);
  });

  test("sem o dono da maquina (MCP_OWNER_USER_ID) nao existe, nem em desenvolvimento", () => {
    expect(enabledProviders(dev({ MCP_OWNER_USER_ID: "" }))).toEqual([]);
    expect(enabledProviders(env({ BRAID_CLAUDE_CODE: "on", MCP_OWNER_USER_ID: "" }))).toEqual([]);
  });
});
