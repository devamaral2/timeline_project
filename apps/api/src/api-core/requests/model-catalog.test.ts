import type { ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { stubMachineOwner } from "../../testing/machine-owner";
import { getServerEnv } from "../../config/env";
import type { ClaudeCodeStatus } from "@repo/claude-code";
import { CatalogModelLists, chatSelectionProblem, claudeCodeSelectionProblem, editSelectionProblem, modelOptions, type PersonProviders, type PublishedProviders } from "./model-catalog";

const env = (values: Record<string, string>) => getServerEnv(values);
/** A oferta do uso gratis, como o worker a gravou no agents.db (ADR 0071): a API nao a le de variavel. */
const OFFER = { model: "~deepseek/deepseek-flash-latest", limit: 10 };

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

const connectionsIn = (options: ModelOptionsDto | undefined) =>
  options?.companies.flatMap((company) => company.models.flatMap((model) => model.connections.map((connection) => ({ ...connection, label: model.name })))) ?? [];
/** Os provedores que as opcoes oferecem, em ordem de id: a ordem da tela e a das empresas. */
const providersIn = (options: ModelOptionsDto | undefined) => [...new Set(connectionsIn(options).map((connection) => connection.provider))].sort();
/** O que um provedor oferece: o id de cada modelo nele, o nome na tela e o nome da conexao; o marcado e o padrao dele. */
const offeredBy = (options: ModelOptionsDto | undefined, provider: string) =>
  connectionsIn(options)
    .filter((connection) => connection.provider === provider)
    .map(({ model, label, name, providerDefault }) => ({ model, label, name, ...(providerDefault ? { providerDefault } : {}) }))
    .sort((left, right) => left.model.localeCompare(right.model));

describe("as opcoes do modo modelo", () => {
  test("sao os provedores que a pessoa ligou; o padrao e o dela, e nenhuma chave do ambiente conta", async () => {
    const person: PersonProviders = { providers: connected("groq", "openai"), default: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } };
    const options = await modelOptions(person, "ana", env({}), routerLists(ok).lists);
    expect(providersIn(options)).toEqual(["groq", "openai"]);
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
    expect(await modelOptions(NOBODY, "ana", env({}), routerLists(ok).lists)).toBeUndefined();
  });

  test("no chat, o modelo so precisa estar no catalogo publicado", async () => {
    const lists = routerLists(ok).lists;
    const choice = { provider: "openai", model: "gpt-6.2-sol", effort: "high" } as const;
    expect(await chatSelectionProblem(choice, CATALOG, env({}), lists)).toBeUndefined();
    expect(await chatSelectionProblem(choice, undefined, env({}), lists)).toBeUndefined();
    expect(await chatSelectionProblem({ ...choice, model: "gpt-1" }, CATALOG, env({}), lists)).toEqual({ code: "model_retired", message: "O modelo gpt-1 não está na lista de OpenAI." });
    expect(await chatSelectionProblem({ ...choice, provider: "azure" }, CATALOG, env({}), lists)).toMatchObject({ code: "model_retired" });
  });

  test("na edicao pelo agente vale a regra do chat, tambem o uso gratis (#491: a edicao conta um pedido)", async () => {
    const lists = routerLists(ok).lists;
    const choice = { provider: "openai", model: "gpt-6.2-sol", effort: "high" } as const;
    const free = { free: OFFER };
    const freeChoice = { ...choice, provider: "free", model: "~deepseek/deepseek-flash-latest" };
    expect(await editSelectionProblem(choice, CATALOG, env({}), lists, {})).toBeUndefined();
    expect(await editSelectionProblem({ ...choice, model: "gpt-1" }, CATALOG, env({}), lists, {})).toMatchObject({ code: "model_retired" });
    expect(await editSelectionProblem(freeChoice, CATALOG, env({}), lists, free)).toBeUndefined();
    // Outro modelo do app e so do administrador, como no chat.
    expect(await editSelectionProblem({ ...freeChoice, model: "x-ai/grok-4.7" }, CATALOG, env({}), lists, free)).toMatchObject({ status: 403, code: "admin_only_model" });
    // Sem o uso gratis neste ambiente, a escolha dele nao vale.
    expect(await editSelectionProblem(freeChoice, CATALOG, env({}), lists, {})).toMatchObject({ code: "model_retired" });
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
  // O dono e o usuario que o auth devolve para a chave que a maquina guarda; o auth de teste responde `bak_<usuario>` com `<usuario>`.
  beforeEach(() => stubMachineOwner("dono"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const OWNER = { BRAID_OWNER_ACCESS_KEY: "bak_dono", AUTH_INTERNAL_URL: "http://127.0.0.1:3700" };
  const dev = (keys: Record<string, string> = {}) => env({ NODE_ENV: "development", ...OWNER, ...keys });
  const claudeLists = (status: ClaudeCodeStatus) =>
    new CatalogModelLists(ok as unknown as typeof fetch, () => 0, { status: async () => status });
  const SUBSCRIBED: ClaudeCodeStatus = {
    available: true,
    subscription: "max",
    models: [
      { id: "default", name: "Padrão do Claude Code", efforts: ["low", "medium", "high"], fast: false, ultracode: false },
      { id: "opus", name: "Opus", resolved: "claude-opus-5-5-20261001", efforts: ["low", "medium", "high", "xhigh", "max"], fast: true, ultracode: true },
    ],
    commands: [],
  };

  const WITH_GROQ: PersonProviders = { providers: connected("groq") };
  const idsFor = async (environment: ReturnType<typeof env>) =>
    providersIn(await modelOptions(NOBODY, "dono", environment, claudeLists(SUBSCRIBED)));

  test("em desenvolvimento entra no seletor, com os modelos que o claude anuncia; sem outro provedor, e o padrao", async () => {
    const options = await modelOptions(WITH_GROQ, "dono", dev(), claudeLists(SUBSCRIBED));
    expect(providersIn(options)).toEqual(["claude_code", "groq"]);
    expect(offeredBy(options, "claude_code")).toEqual([
      { model: "default", label: "Padrão do Claude (local)", name: "Claude (local)", providerDefault: true },
      { model: "opus", label: "Opus", name: "Claude (local)" },
    ]);
    expect(options?.default.provider).toBe("groq");

    const alone = await modelOptions(NOBODY, "dono", dev(), claudeLists(SUBSCRIBED));
    expect(alone?.default).toEqual({ provider: "claude_code", model: "default", effort: "medium" });
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "opus", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toBeUndefined();
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "gpt", effort: "high" }, dev(), claudeLists(SUBSCRIBED))).toContain("não está na lista");
  });

  test("nas opcoes por empresa ele e uma conexao do modelo da Anthropic, com o que o proprio claude declara", async () => {
    const published: PublishedProviders = [{ id: "anthropic", name: "Anthropic", models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: ["low", "max"] }] }];
    const person: PersonProviders = { providers: [{ id: "anthropic", name: "Anthropic", defaultModel: "claude-opus-5-5", models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }] }], published };

    const options = await modelOptions(person, "dono", dev(), claudeLists(SUBSCRIBED));

    expect(options?.companies).toEqual([{
      id: "anthropic",
      name: "Anthropic",
      models: [
        {
          id: "anthropic/claude-opus-5-5",
          name: "Claude Opus 5.5",
          connections: [
            { provider: "claude_code", name: "Claude (local)", model: "opus", efforts: ["low", "medium", "high", "xhigh", "max"], fast: true, ultracode: true },
            { provider: "anthropic", name: "Anthropic", model: "claude-opus-5-5", efforts: ["low", "max"], fast: false, ultracode: false, providerDefault: true },
          ],
        },
        expect.objectContaining({ name: "Padrão do Claude (local)" }),
      ],
    }]);
  });

  test("no Claude local o nivel e as chaves valem so nos modelos em que o claude os declara", async () => {
    const lists = claudeLists(SUBSCRIBED);
    const problem = (selection: Record<string, unknown>) =>
      chatSelectionProblem({ provider: "claude_code", model: "opus", effort: "xhigh", ...selection } as ModelSelection, undefined, dev(), lists);

    expect(await problem({ fast: true, ultracode: true })).toBeUndefined();
    expect(await problem({ effort: "none" })).toEqual({ code: "invalid_input", message: "O modelo opus não tem este nível de esforço." });
    expect(await problem({ model: "default", effort: "high", fast: true })).toMatchObject({ code: "invalid_input" });
    expect(await problem({ model: "default", effort: "high", ultracode: true })).toMatchObject({ code: "invalid_input" });
    expect(await problem({ model: "default", effort: "high", fast: false, ultracode: false })).toBeUndefined();
  });

  test("sem login na assinatura ele sai do seletor e a escolha dele nao vale", async () => {
    const off = claudeLists({ available: false, reason: "sem login" });
    const options = await modelOptions(WITH_GROQ, "dono", dev(), off);
    expect(providersIn(options)).toEqual(["groq"]);
    expect(await modelOptions(NOBODY, "dono", dev(), off)).toBeUndefined();
    expect(await claudeCodeSelectionProblem({ provider: "claude_code", model: "default", effort: "high" }, dev(), off)).toContain("não está ligado");
  });

  test("fora de desenvolvimento nao existe, a nao ser que BRAID_CLAUDE_CODE o ligue; so o dono o ve", async () => {
    expect(await idsFor(env({}))).toEqual([]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", ...OWNER }))).toEqual(["claude_code"]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", ...OWNER, BRAID_OWNER_ACCESS_KEY: "bak_outro" }))).toEqual([]);
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", ...OWNER, BRAID_OWNER_ACCESS_KEY: "" }))).toEqual([]);
    // Uma chave que o auth recusa (revogada) nao da dono a ninguem, nem a quem a guardou.
    expect(await idsFor(env({ BRAID_CLAUDE_CODE: "on", ...OWNER, BRAID_OWNER_ACCESS_KEY: "bak_revogada" }))).toEqual([]);
    expect(await idsFor(dev({ BRAID_CLAUDE_CODE: "off" }))).toEqual([]);
  });
});

describe("o nivel e as chaves fora do Claude local (spec #509)", () => {
  const lists = routerLists(ok).lists;
  const published: PublishedProviders = [
    { id: "openrouter", name: "OpenRouter", models: [{ id: "~deepseek/deepseek-flash-latest", name: "DeepSeek", efforts: ["low", "high"] }] },
    { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: [] }] },
  ];
  const free = { free: OFFER };

  test("o modelo gratis aceita os niveis do mesmo modelo no OpenRouter, e nenhuma chave", async () => {
    const choice = { provider: "free", model: OFFER.model, effort: "high" } as const;
    expect(await chatSelectionProblem(choice, published, env({}), lists, free)).toBeUndefined();
    expect(await chatSelectionProblem({ ...choice, effort: "max" }, published, env({}), lists, free)).toMatchObject({ code: "invalid_input" });
    expect(await chatSelectionProblem({ ...choice, fast: true }, published, env({}), lists, free)).toMatchObject({ code: "invalid_input" });
  });

  test("um modelo sem niveis aceita qualquer um, e o Modo rapido nao existe com chave de API, nem sem o catalogo publicado", async () => {
    const choice = { provider: "openai", model: "gpt-6.2-sol", effort: "max" } as const;
    expect(await chatSelectionProblem(choice, published, env({}), lists)).toBeUndefined();
    expect(await chatSelectionProblem({ ...choice, fast: true }, published, env({}), lists)).toMatchObject({ code: "invalid_input" });
    expect(await chatSelectionProblem({ ...choice, ultracode: true }, undefined, env({}), lists)).toMatchObject({ code: "invalid_input" });
  });

  test("so o OpenRouter com a chave da pessoa deixa exigir que os dados nao sejam coletados", async () => {
    const ask = (provider: string, model: string) =>
      chatSelectionProblem({ provider, model, effort: "low", noDataCollection: true }, published, env({}), lists, free);
    expect(await ask("openrouter", "~deepseek/deepseek-flash-latest")).toBeUndefined();
    expect(await ask("openai", "gpt-6.2-sol")).toMatchObject({ code: "invalid_input" });
    // O uso gratis ja sai sempre com ela: nao ha o que escolher.
    expect(await ask("free", OFFER.model)).toMatchObject({ code: "invalid_input" });
  });

  test("a escolha inicial leva o nivel que o modelo aceita", async () => {
    const person: PersonProviders = { providers: connected("groq"), published: [{ id: "groq", name: "Groq", models: [{ id: "openai/gpt-oss-120b", name: "GPT OSS 120B", efforts: ["low", "high"] }] }] };
    expect((await modelOptions(person, "ana", env({}), lists))?.default.effort).toBe("low");
  });
});

describe("o modelo do app que nao e o gratis (#492)", () => {
  const lists = routerLists(ok).lists;
  const free = { free: { model: "~deepseek/deepseek-flash-latest", limit: 3 } };
  const router: PublishedProviders = [{ id: "openrouter", name: "OpenRouter", models: [{ id: "~deepseek/deepseek-flash-latest", name: "DeepSeek" }, { id: "x-ai/grok-4.7", name: "Grok" }] }];
  const choice = (model: string) => ({ provider: "free", model, effort: "high" }) as const;

  test("o modelo gratis vale para todos", async () => {
    expect(await chatSelectionProblem(choice("~deepseek/deepseek-flash-latest"), router, env({}), lists, free)).toBeUndefined();
    expect(await chatSelectionProblem(choice("~deepseek/deepseek-flash-latest"), router, env({}), lists, { ...free, admin: true })).toBeUndefined();
  });

  test("a pessoa comum que pede outro modelo do OpenRouter e recusada com 403, mesmo um que existe", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, env({}), lists, free)).toMatchObject({ status: 403, code: "admin_only_model" });
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, env({}), lists, { ...free, admin: false })).toMatchObject({ status: 403, code: "admin_only_model" });
  });

  test("o administrador escolhe qualquer modelo que o OpenRouter lista", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, env({}), lists, { ...free, admin: true })).toBeUndefined();
  });

  test("o administrador nao escolhe um modelo que o OpenRouter nao lista, nem sem o catalogo publicado", async () => {
    expect(await chatSelectionProblem(choice("x/inventado"), router, env({}), lists, { ...free, admin: true })).toMatchObject({ code: "model_retired" });
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), undefined, env({}), lists, { ...free, admin: true })).toMatchObject({ code: "model_retired" });
  });

  test("sem o uso gratis neste ambiente nao ha chave do app, nem para o administrador", async () => {
    expect(await chatSelectionProblem(choice("x-ai/grok-4.7"), router, env({}), lists, { admin: true })).toMatchObject({ code: "model_retired" });
  });

  test("o ambiente da API nao liga o uso gratis: so a oferta que o worker gravou conta (ADR 0071)", async () => {
    const withVariables = env({ FREE_MODEL: OFFER.model, FREE_REQUEST_LIMIT: "10" });
    expect(await chatSelectionProblem(choice(OFFER.model), router, withVariables, lists)).toMatchObject({ code: "model_retired" });
  });
});

describe("o modelo gratis no seletor (#493)", () => {
  const FREE_MODEL = "~deepseek/deepseek-flash-latest";
  const limited = (used: number, limit = 10) => ({ status: "limited", model: FREE_MODEL, used, limit, remaining: limit - used }) as const;
  const person: PersonProviders = { providers: connected("groq"), default: { provider: "groq", model: "openai/gpt-oss-120b", effort: "low" } };

  test("quem nao tem chave nenhuma recebe o modelo gratis, que e o padrao dela, com o que resta", async () => {
    const options = await modelOptions(NOBODY, "ana", env({}), routerLists(ok).lists, limited(3));
    expect(providersIn(options)).toEqual(["free"]);
    expect(offeredBy(options, "free")).toEqual([{ model: FREE_MODEL, label: "Modelo grátis", name: "Grátis", providerDefault: true }]);
    expect(options?.default).toEqual({ provider: "free", model: FREE_MODEL, effort: "medium" });
    expect(options?.free).toEqual(limited(3));
  });

  test("o modelo gratis leva o nome que o OpenRouter publica e a empresa que o fez", async () => {
    const published: PublishedProviders = [{ id: "openrouter", name: "OpenRouter", models: [{ id: FREE_MODEL, name: "DeepSeek: DeepSeek Flash Latest" }] }];
    const options = await modelOptions({ ...NOBODY, published }, "ana", env({}), routerLists(ok).lists, limited(3));
    expect(options?.companies).toMatchObject([{ id: "deepseek", models: [{ id: `free/${FREE_MODEL}`, name: "DeepSeek Flash Latest" }] }]);
  });

  test("com a chave salva, o padrao dela vale e o gratis segue no seletor enquanto sobrar saldo", async () => {
    const options = await modelOptions(person, "ana", env({}), routerLists(ok).lists, limited(9));
    expect(providersIn(options)).toEqual(["free", "groq"]);
    expect(options?.default).toEqual(person.default);
    expect(options?.free).toMatchObject({ remaining: 1 });
  });

  test("sem saldo o gratis sai do seletor mas o saldo zero continua dito; sem chave o modo nao existe", async () => {
    const options = await modelOptions(person, "ana", env({}), routerLists(ok).lists, limited(10));
    expect(providersIn(options)).toEqual(["groq"]);
    expect(options?.free).toEqual(limited(10));
    expect(await modelOptions(NOBODY, "ana", env({}), routerLists(ok).lists, limited(10))).toBeUndefined();
  });

  test("sem o uso gratis neste ambiente nada muda", async () => {
    const options = await modelOptions(person, "ana", env({}), routerLists(ok).lists, { status: "off" });
    expect(providersIn(options)).toEqual(["groq"]);
    expect(options).not.toHaveProperty("free");
    expect(await modelOptions(NOBODY, "ana", env({}), routerLists(ok).lists, { status: "off" })).toBeUndefined();
  });

  test("o administrador nao tem limite, e a lista dele tambem so tem o que ele ligou e o modelo gratis", async () => {
    const usage = { status: "unlimited", model: FREE_MODEL } as const;
    const withRouter: PersonProviders = { ...person, published: [{ id: "openrouter", name: "OpenRouter", models: [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }] }] };
    const options = await modelOptions(withRouter, "ana", env({}), routerLists(ok).lists, usage);
    expect(providersIn(options)).toEqual(["free", "groq"]);
    expect(offeredBy(options, "free").map(({ model }) => model)).toEqual([FREE_MODEL]);
    expect(options?.free).toEqual(usage);
  });

  test("com o padrao da pessoa sem chave, o gratis nao o substitui: o padrao dela vai em unavailableDefault", async () => {
    const broken: PersonProviders = { providers: [], default: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } };
    const options = await modelOptions(broken, "ana", env({}), routerLists(ok).lists, limited(0));
    expect(options?.unavailableDefault).toEqual(broken.default);
  });
});

test("os codigos do uso gratis do contrato sao os do @repo/agents", async () => {
  const contracts = await import("@repo/contracts");
  const agents = await import("@repo/agents/store");
  const catalog = await import("@repo/agents/catalog");
  expect(contracts.FREE_LIMIT_REACHED_CODE).toBe(agents.FREE_LIMIT_CODE);
  expect(contracts.FREE_STEP_LIMIT_CODE).toBe(agents.FREE_STEP_LIMIT_CODE);
  expect(contracts.FREE_UNAVAILABLE_CODE).toBe(agents.FREE_UNAVAILABLE_CODE);
  expect(contracts.ADMIN_ONLY_MODEL_CODE).toBe(catalog.ADMIN_ONLY_MODEL_CODE);
});
