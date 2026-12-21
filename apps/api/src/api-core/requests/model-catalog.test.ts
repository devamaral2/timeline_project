import { describe, expect, test, vi } from "vitest";
import { getServerEnv } from "../../config/env";
import type { ClaudeCodeStatus } from "@repo/claude-code";
import { CatalogModelLists, chatSelectionProblem, claudeCodeSelectionProblem, editSelectionProblem, modelOptions, type PersonProviders, type PublishedProviders } from "./model-catalog";

const env = (keys: Record<string, string>) => getServerEnv({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", OPENROUTER_API_KEY: "", ...keys });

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

const CATALOG: PublishedProviders = [
  { id: "groq", name: "Groq", defaultModel: "openai/gpt-oss-120b", models: [{ id: "openai/gpt-oss-120b", name: "GPT OSS 120B" }] },
  { id: "openai", name: "OpenAI", defaultModel: "gpt-6.2-sol", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }] },
];
const connected = (...ids: string[]): PersonProviders["providers"] =>
  ids.map((id) => {
    const provider = CATALOG.find((item) => item.id === id)!;
    return { id, name: provider.name, defaultModel: provider.defaultModel!, models: [...provider.models] };
  });
const NOBODY: PersonProviders = { providers: [] };

describe("as opcoes do modo modelo", () => {
  test("sao os provedores que a pessoa ligou; o padrao e o dela, e nenhuma chave do ambiente conta", async () => {
    const person: PersonProviders = { providers: connected("groq", "openai"), default: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } };
    const options = await modelOptions(person, "ana", env({ ANTHROPIC_API_KEY: "sk" }), routerLists(ok).lists);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["groq", "openai"]);
    expect(options?.efforts).toEqual(["low", "medium", "high", "max"]);
    expect(options?.default).toEqual(person.default);
  });

  test("com o padrao sem chave ou aposentado, a escolha inicial e o primeiro provedor ligado", async () => {
    const person: PersonProviders = { providers: connected("groq"), default: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } };
    const options = await modelOptions(person, "ana", env({}), routerLists(ok).lists);
    expect(options?.default).toEqual({ provider: "groq", model: "openai/gpt-oss-120b", effort: "medium" });
    // O web não troca de provedor em silêncio (spec #434): recebe também o padrão da pessoa e é ele que usa.
    expect(options?.unavailableDefault).toEqual(person.default);
  });

  test("com o padrao em uso, ou sem padrao gravado, nao ha padrao indisponivel", async () => {
    const usable: PersonProviders = { providers: connected("groq"), default: { provider: "groq", model: "openai/gpt-oss-120b", effort: "low" } };
    expect(await modelOptions(usable, "ana", env({}), routerLists(ok).lists)).not.toHaveProperty("unavailableDefault");
    expect(await modelOptions({ providers: connected("groq") }, "ana", env({}), routerLists(ok).lists)).not.toHaveProperty("unavailableDefault");
  });

  test("sem nenhum provedor ligado o modo nao existe, mesmo com chave no ambiente", async () => {
    expect(await modelOptions(NOBODY, "ana", env({ ANTHROPIC_API_KEY: "sk" }), routerLists(ok).lists)).toBeUndefined();
  });

  test("no chat, o modelo so precisa estar no catalogo publicado", async () => {
    const lists = routerLists(ok).lists;
    const choice = { provider: "openai", model: "gpt-6.2-sol", effort: "high" } as const;
    expect(await chatSelectionProblem(choice, CATALOG, env({}), lists)).toBeUndefined();
    expect(await chatSelectionProblem(choice, undefined, env({}), lists)).toBeUndefined();
    expect(await chatSelectionProblem({ ...choice, model: "gpt-1" }, CATALOG, env({}), lists)).toEqual({ code: "model_retired", message: "O modelo gpt-1 não está na lista de OpenAI." });
    expect(await chatSelectionProblem({ ...choice, provider: "azure" }, CATALOG, env({}), lists)).toMatchObject({ code: "model_retired" });
  });

  test("na edicao pelo agente vale a regra do chat, sem o uso gratis, que ainda nao chegou a ela", async () => {
    const lists = routerLists(ok).lists;
    const choice = { provider: "openai", model: "gpt-6.2-sol", effort: "high" } as const;
    const free = env({ FREE_USAGE: "on", OPENROUTER_API_KEY: "or" });
    expect(await editSelectionProblem(choice, CATALOG, env({}), lists)).toBeUndefined();
    expect(await editSelectionProblem({ ...choice, model: "gpt-1" }, CATALOG, env({}), lists)).toMatchObject({ code: "model_retired" });
    expect(await editSelectionProblem({ ...choice, provider: "free", model: "~deepseek/deepseek-flash-latest" }, CATALOG, free, lists)).toEqual({
      code: "model_retired",
      message: "O uso grátis ainda não vale para a edição pelo agente.",
    });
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

  const WITH_GROQ: PersonProviders = { providers: connected("groq") };
  const idsFor = async (environment: ReturnType<typeof env>) =>
    (await modelOptions(NOBODY, "dono", environment, claudeLists(SUBSCRIBED)))?.providers.map((provider) => provider.id) ?? [];

  test("em desenvolvimento entra por ultimo no seletor, com os modelos que o claude anuncia; sem outro provedor, e o padrao", async () => {
    const options = await modelOptions(WITH_GROQ, "dono", dev(), claudeLists(SUBSCRIBED));
    expect(options?.providers.map((provider) => provider.id)).toEqual(["groq", "claude_code"]);
    expect(options?.providers[1]).toEqual({ id: "claude_code", name: "Claude (assinatura)", defaultModel: "default", models: SUBSCRIBED.models });
    expect(options?.default.provider).toBe("groq");

    const alone = await modelOptions(NOBODY, "dono", dev(), claudeLists(SUBSCRIBED));
    expect(alone?.default).toEqual({ provider: "claude_code", model: "default", effort: "medium" });
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "opus", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toBeUndefined();
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "gpt", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toContain("não está na lista");
  });

  test("sem login na assinatura ele sai do seletor e a escolha dele nao vale", async () => {
    const off = claudeLists({ available: false, reason: "sem login" });
    const options = await modelOptions(WITH_GROQ, "dono", dev(), off);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["groq"]);
    expect(await modelOptions(NOBODY, "dono", dev(), off)).toBeUndefined();
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "default", effort: "high" }, dev(), off)).toContain("não está ligado");
  });

  test("fora de desenvolvimento nao existe, a nao ser que BRAID_CLAUDE_CODE o ligue; so o dono o ve", async () => {
    expect(await idsFor(env({}))).toEqual([]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", MCP_OWNER_USER_ID: "dono" }))).toEqual(["claude_code"]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", MCP_OWNER_USER_ID: "outro" }))).toEqual([]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", MCP_OWNER_USER_ID: "" }))).toEqual([]);
    expect(await idsFor(dev({ BRAID_CLAUDE_CODE: "off" }))).toEqual([]);
  });
});

describe("o modelo do app que nao e o gratis (#492)", () => {
  const lists = routerLists(ok).lists;
  const free = env({ FREE_MODEL: "~deepseek/deepseek-flash-latest", FREE_REQUEST_LIMIT: "3" });
  const router: PublishedProviders = [{ id: "openrouter", name: "OpenRouter", models: [{ id: "~deepseek/deepseek-flash-latest", name: "DeepSeek" }, { id: "x-ai/grok-4.7", name: "Grok" }] }];
  const choice = (model: string) => ({ provider: "free", model, effort: "high" }) as const;

  test("o modelo gratis vale para todos", async () => {
    expect(await chatSelectionProblem(choice("~deepseek/deepseek-flash-latest"), router, free, lists)).toBeUndefined();
    expect(await chatSelectionProblem(choice("~deepseek/deepseek-flash-latest"), router, free, lists, { admin: true })).toBeUndefined();
  });

  test("a pessoa comum que pede outro modelo do OpenRouter e recusada com 403, mesmo um que existe", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, free, lists)).toMatchObject({ status: 403, code: "admin_only_model" });
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, free, lists, { admin: false })).toMatchObject({ status: 403, code: "admin_only_model" });
  });

  test("o administrador escolhe qualquer modelo que o OpenRouter lista", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, free, lists, { admin: true })).toBeUndefined();
  });

  test("o administrador nao escolhe um modelo que o OpenRouter nao lista, nem sem o catalogo publicado", async () => {
    expect(await chatSelectionProblem(choice("x/inventado"), router, free, lists, { admin: true })).toMatchObject({ code: "model_retired" });
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), undefined, free, lists, { admin: true })).toMatchObject({ code: "model_retired" });
  });

  test("sem o uso gratis neste ambiente nao ha chave do app, nem para o administrador", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, env({}), lists, { admin: true })).toMatchObject({ code: "model_retired" });
  });
});
