import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelUnavailableError } from "./builtin-model";
import { CatalogModelLists, type CatalogHttp } from "./model-catalog";
import { modelSelectionFromEnv, resolveModelChoice } from "./model-selection";

afterEach(() => vi.unstubAllEnvs());

const routerHttp: CatalogHttp = async () =>
  new Response(
    JSON.stringify({
      data: [
        { id: "x-ai/grok-4.7", name: "Grok", supported_parameters: ["tools"] },
        { id: "acme/modelo-novo-1", name: "Modelo Novo", supported_parameters: ["tools"] },
      ],
    }),
  );

describe("resolveModelChoice", () => {
  it("a escolha vira o modelo do pi e o esforco segue junto, para o completeStructured", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "chave");

    const resolved = await resolveModelChoice({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" });

    expect(resolved.model.provider).toBe("anthropic");
    expect(resolved.model.id).toBe("claude-sonnet-5-5");
    expect(resolved.effort).toBe("high");
    expect(typeof resolved.streamFn).toBe("function");
  });

  it("recusa o provedor que o catalogo nao tem (o claude_code e da S13) com a razao, sem tentar o pi", async () => {
    await expect(resolveModelChoice({ provider: "claude_code", model: "default", effort: "medium" })).rejects.toBeInstanceOf(ModelUnavailableError);
    await expect(resolveModelChoice({ provider: "claude_code", model: "default", effort: "medium" })).rejects.toThrow(/claude_code/);
  });

  it("com a lista do catalogo, recusa o modelo fora dela antes de olhar o pi", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "chave");
    const lists = new CatalogModelLists(routerHttp);
    const keys = { anthropic: "chave" };

    await expect(resolveModelChoice({ provider: "anthropic", model: "claude-opus-1", effort: "low" }, { keys, lists })).rejects.toThrow(/não está na lista/);
    await expect(resolveModelChoice({ provider: "openai", model: "gpt-6.2-sol", effort: "low" }, { keys, lists })).rejects.toThrow(/não está ligado/);
    await expect(resolveModelChoice({ provider: "anthropic", model: "claude-opus-5-5", effort: "low" }, { keys, lists })).resolves.toMatchObject({
      model: { id: "claude-opus-5-5" },
    });
  });

  it("um modelo do OpenRouter que a API dele lista e o catalogo do pi ainda nao tem e chamado mesmo assim, sem tarifa", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "chave");
    const lists = new CatalogModelLists(routerHttp);

    const resolved = await resolveModelChoice({ provider: "openrouter", model: "acme/modelo-novo-1", effort: "max" }, { keys: { openrouter: "chave" }, lists });

    expect(resolved.model.id).toBe("acme/modelo-novo-1");
    expect(resolved.model.provider).toBe("openrouter");
    expect(resolved.model.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(resolved.model.reasoning).toBe(false);
  });

  it("fora do OpenRouter, um modelo que o pi nao conhece continua recusado", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "chave");
    await expect(resolveModelChoice({ provider: "anthropic", model: "claude-inexistente", effort: "low" })).rejects.toThrow(/not in the catalog/);
  });
});

describe("modelSelectionFromEnv", () => {
  it("le AGENT_LLM_PROVIDER e AGENT_LLM_MODEL; falta um deles, nao ha escolha", () => {
    expect(modelSelectionFromEnv({ AGENT_LLM_PROVIDER: "openrouter", AGENT_LLM_MODEL: "x-ai/grok-4.7" })).toEqual({
      provider: "openrouter",
      model: "x-ai/grok-4.7",
    });
    expect(modelSelectionFromEnv({ AGENT_LLM_PROVIDER: "openrouter" })).toBeUndefined();
    expect(modelSelectionFromEnv({ AGENT_LLM_PROVIDER: "", AGENT_LLM_MODEL: "x" })).toBeUndefined();
  });
});
