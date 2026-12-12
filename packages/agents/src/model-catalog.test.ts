import { describe, expect, it, vi } from "vitest";
import {
  CatalogModelLists,
  enabledProviders,
  modelModeEnabled,
  modelOptions,
  providerKeysFromEnv,
  selectionProblem,
  thinkingLevelFor,
  type CatalogHttp,
} from "./model-catalog";

const keys = (present: Record<string, string>) => providerKeysFromEnv({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", OPENROUTER_API_KEY: "", ...present });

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
  const http = vi.fn(reply);
  const lists = new CatalogModelLists(http as unknown as CatalogHttp, () => now);
  return { lists, http, advance: (ms: number) => { now += ms; } };
}

const ok = () => Promise.resolve(new Response(JSON.stringify(ROUTER_MODELS)));

describe("o catalogo do modo modelo", () => {
  it("so os provedores com chave entram, na ordem do seletor; o padrao e o primeiro deles", async () => {
    const only = keys({ OPENROUTER_API_KEY: "or", OPENAI_API_KEY: "oa" });
    expect(enabledProviders(only)).toEqual(["openai", "openrouter"]);
    const options = await modelOptions(only, routerLists(ok).lists);
    expect(options?.providers.map((provider) => provider.id)).toEqual(["openai", "openrouter"]);
    expect(options?.efforts).toEqual(["low", "medium", "high", "max"]);
    expect(options?.default).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "medium" });
    for (const provider of options?.providers ?? []) {
      expect(provider.models.map((model) => model.id)).toContain(provider.defaultModel);
    }
  });

  it("na Anthropic o padrao, antes de alguem escolher um modelo, e o Haiku", async () => {
    const options = await modelOptions(keys({ ANTHROPIC_API_KEY: "sk" }), routerLists(ok).lists);
    expect(options?.default).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
    expect(options?.providers[0]?.defaultModel).toBe("claude-haiku-5-5");
    expect(options?.providers[0]?.models.map((model) => model.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  it("sem nenhuma chave o modo nao existe", async () => {
    const none = keys({});
    expect(modelModeEnabled(none)).toBe(false);
    expect(await modelOptions(none, routerLists(ok).lists)).toBeUndefined();
  });

  it("a Anthropic e a OpenAI aceitam so a lista curada", async () => {
    const both = keys({ ANTHROPIC_API_KEY: "sk" });
    const { lists } = routerLists(ok);
    expect(await selectionProblem({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" }, both, lists)).toBeUndefined();
    expect(await selectionProblem({ provider: "openai", model: "gpt-6.2-sol", effort: "high" }, both, lists)).toContain("não está ligado");
    expect(await selectionProblem({ provider: "anthropic", model: "claude-opus-1", effort: "high" }, both, lists)).toContain("não está na lista");
  });

  it("um provedor que o catalogo nao conhece (o claude_code e da S13) nunca vale aqui", async () => {
    const all = keys({ ANTHROPIC_API_KEY: "sk" });
    expect(await selectionProblem({ provider: "claude_code", model: "default", effort: "high" }, all, routerLists(ok).lists)).toContain("não está ligado");
  });
});

describe("a lista do OpenRouter", () => {
  it("vem da API dele: so os modelos com ferramentas, sem as variantes batch, em ordem alfabetica, por uma hora", async () => {
    const { lists, http, advance } = routerLists(ok);
    const models = await lists.models("openrouter");
    expect(models).toEqual([
      { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5" },
      { id: "x-ai/grok-4.7", name: "SpaceXAI: Grok 4.7" },
    ]);
    await lists.models("openrouter");
    expect(http).toHaveBeenCalledTimes(1);
    advance(60 * 60 * 1000 + 1);
    await lists.models("openrouter");
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("consultas simultaneas dividem uma so chamada a API", async () => {
    const { lists, http } = routerLists(ok);
    await Promise.all([lists.models("openrouter"), lists.models("openrouter")]);
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("qualquer modelo da lista dele vale no pedido; o padrao e o curado quando existe, senao o primeiro", async () => {
    const router = keys({ OPENROUTER_API_KEY: "or" });
    const { lists } = routerLists(ok);
    expect(await selectionProblem({ provider: "openrouter", model: "anthropic/claude-sonnet-5.5", effort: "max" }, router, lists)).toBeUndefined();
    expect(await selectionProblem({ provider: "openrouter", model: "google/gemini-omni-1.2-flash", effort: "max" }, router, lists)).toContain("não está na lista");
    expect((await modelOptions(router, lists))?.default.model).toBe("anthropic/claude-sonnet-5.5");
  });

  it("fora do ar, vale a lista curada e a consulta volta em um minuto", async () => {
    const { lists, http, advance } = routerLists(() => Promise.resolve(new Response("erro", { status: 503 })));
    const models = await lists.models("openrouter");
    expect(models.map((model) => model.id)).toContain("google/gemini-4-neon");
    advance(61 * 1000);
    await lists.models("openrouter");
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("uma resposta sem nenhum modelo com ferramentas tambem cai na lista curada", async () => {
    const { lists } = routerLists(() => Promise.resolve(new Response(JSON.stringify({ data: [] }))));
    expect((await lists.models("openrouter")).map((model) => model.id)).toContain("x-ai/grok-4.7");
  });
});

describe("o esforco", () => {
  it("cada nivel do seletor vira o nivel de raciocinio do pi; o maximo e xhigh no OpenRouter e max nos demais", () => {
    expect(thinkingLevelFor("low", "anthropic")).toBe("low");
    expect(thinkingLevelFor("medium", "openai")).toBe("medium");
    expect(thinkingLevelFor("high", "openrouter")).toBe("high");
    expect(thinkingLevelFor("max", "anthropic")).toBe("max");
    expect(thinkingLevelFor("max", "openai")).toBe("max");
    expect(thinkingLevelFor("max", "openrouter")).toBe("xhigh");
  });
});
