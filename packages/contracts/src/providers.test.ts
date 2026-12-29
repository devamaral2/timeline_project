import { describe, expect, it } from "vitest";
import { CUSTOM_MODEL_CONTEXT_WINDOW, CUSTOM_MODEL_MAX_TOKENS, customProviderBaseUrl } from "./providers";
import { createCustomProviderInputSchema, updateCustomProviderInputSchema } from "./schemas";

describe("o endereco de uma API personalizada", () => {
  it.each([
    ["https://models.exemplo.com/v1", "https://models.exemplo.com/v1"],
    ["  https://Models.Exemplo.com/v1/  ", "https://models.exemplo.com/v1"],
    ["https://models.exemplo.com", "https://models.exemplo.com"],
    ["https://models.exemplo.com:443/a/b//", "https://models.exemplo.com/a/b"],
  ])("%s vale como %s", (raw, saved) => expect(customProviderBaseUrl(raw)).toBe(saved));

  it.each([
    "", "models.exemplo.com/v1", "http://models.exemplo.com/v1", "https://models.exemplo.com:8443/v1", "https://user:senha@models.exemplo.com/v1",
    "https://models.exemplo.com/v1?key=abc", "https://models.exemplo.com/v1#abc", "https://localhost/v1", "https://auth/v1", "https://10.0.0.5/v1",
    "https://2130706433/v1", "https://0x7f.1/v1", "https://[::1]/v1", "https://auth.braid.svc.cluster.local/v1", "https://nas.lan/v1",
    "https://models.exemplo.com/{conta}/v1", "https://models.exemplo.com/a b", `https://models.exemplo.com/${"a".repeat(600)}`,
  ])("recusa %s", (raw) => expect(customProviderBaseUrl(raw)).toBeUndefined());
});

describe("o cadastro de uma API personalizada", () => {
  const input = { name: " Tadeu Models ", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true, models: [{ id: "meta-muse-glimmer" }] };

  it("completa o que faltou com o que o pi assume", () => {
    expect(createCustomProviderInputSchema.parse(input)).toEqual({
      name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true,
      models: [{ id: "meta-muse-glimmer", name: "meta-muse-glimmer", reasoning: false, images: false, contextWindow: CUSTOM_MODEL_CONTEXT_WINDOW, maxTokens: CUSTOM_MODEL_MAX_TOKENS }],
    });
  });

  it.each([
    ["sem modelo", { models: [] }],
    ["modelos repetidos", { models: [{ id: "a" }, { id: "a" }] }],
    ["id com espaco", { models: [{ id: "a b" }] }],
    ["nome com quebra de linha", { name: "a\nb" }],
    ["formato que o app nao fala", { api: "bedrock-converse-stream" }],
    ["contexto pequeno demais", { models: [{ id: "a", contextWindow: 10 }] }],
    ["uma chave no cadastro", { apiKey: "sk-123" }],
    ["cabecalhos livres", { headers: { "x-api-key": "sk-123" } }],
  ])("recusa %s", (_what, changes) => expect(createCustomProviderInputSchema.safeParse({ ...input, ...changes }).success).toBe(false));

  it("a edicao nao aceita o endereco", () => {
    const { baseUrl: _baseUrl, ...change } = input;
    expect(updateCustomProviderInputSchema.safeParse(change).success).toBe(true);
    expect(updateCustomProviderInputSchema.safeParse(input).success).toBe(false);
  });
});
