import { describe, expect, it } from "vitest";
import { buildUsageUpdatePayload, computeCacheSavings, resolveCacheRetention, resolveCacheTtl } from "./cache-metrics";
import type { Api, Model, Usage } from "./pi";

function makeUsage(overrides: Partial<Usage> = {}): Usage {
  return {
    input: 1000,
    output: 200,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 1200,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    ...overrides,
  };
}

function anthropicModel(overrides: Partial<Model<"anthropic-messages">> = {}): Model<"anthropic-messages"> {
  return {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    api: "anthropic-messages",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    reasoning: true,
    input: ["text"],
    cost: {
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
      tiers: [{ inputTokensAbove: 100_000, input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
    },
    promptCache: { short: 300, long: 3600 },
    contextWindow: 200_000,
    maxTokens: 16_384,
    ...overrides,
  };
}

function openaiModel(explicitMode: boolean): Model<"openai-responses"> {
  return {
    id: explicitMode ? "gpt-6.2-sol" : "gpt-6-luna",
    name: "GPT",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com",
    reasoning: true,
    input: ["text"],
    cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    contextWindow: 200_000,
    maxTokens: 16_384,
    compat: explicitMode ? { supportsExplicitPromptCacheMode: true, supportsLongCacheRetention: true } : {},
  };
}

describe("cache-metrics", () => {
  it("resolve a retencao por parametro ou PI_CACHE_RETENTION", () => {
    expect(resolveCacheRetention(undefined, {})).toBe("short");
    expect(resolveCacheRetention(undefined, { PI_CACHE_RETENTION: "long" })).toBe("long");
    expect(resolveCacheRetention("none", { PI_CACHE_RETENTION: "long" })).toBe("none");
  });

  it("calcula TTL garantido da Anthropic em 5 min (short), 1h (long) e cacheWrite1h explicito", () => {
    const model = anthropicModel();
    expect(resolveCacheTtl(model, { cacheRead: 0, cacheWrite: 0 })).toBeUndefined();
    expect(resolveCacheTtl(model, { cacheRead: 5000, cacheWrite: 0 }, { env: {} })).toEqual({
      ttlSeconds: 300,
      ttlKind: "guaranteed",
    });
    expect(resolveCacheTtl(model, { cacheRead: 5000, cacheWrite: 0 }, { env: { PI_CACHE_RETENTION: "long" } })).toEqual({
      ttlSeconds: 3600,
      ttlKind: "guaranteed",
    });
    expect(resolveCacheTtl(model, { cacheRead: 0, cacheWrite: 5000, cacheWrite1h: 5000 }, { env: {} })).toEqual({
      ttlSeconds: 3600,
      ttlKind: "guaranteed",
    });
  });

  it("calcula TTL estimado da OpenAI (5m short, 30m explicito ou 24h long) e gerenciado no OpenRouter", () => {
    const explicit = openaiModel(true);
    const legacy = openaiModel(false);
    expect(resolveCacheTtl(explicit, { cacheRead: 1000, cacheWrite: 0 }, { env: {} })).toEqual({
      ttlSeconds: 300,
      ttlKind: "estimated",
    });
    expect(resolveCacheTtl(explicit, { cacheRead: 1000, cacheWrite: 0 }, { env: { PI_CACHE_RETENTION: "long" } })).toEqual({
      ttlSeconds: 1800,
      ttlKind: "estimated",
    });
    expect(resolveCacheTtl(legacy, { cacheRead: 1000, cacheWrite: 0 }, { env: { PI_CACHE_RETENTION: "long" } })).toEqual({
      ttlSeconds: 86400,
      ttlKind: "estimated",
    });

    const gemini = {
      id: "google/gemini-4-neon",
      api: "openai-completions",
      provider: "openrouter",
    } as Model<"openai-completions">;
    expect(resolveCacheTtl(gemini, { cacheRead: 1000, cacheWrite: 0 })).toEqual({
      ttlKind: "provider_managed",
    });
    const orAnthropic = { ...gemini, id: "anthropic/claude-sonnet-5.5" };
    expect(resolveCacheTtl(orAnthropic, { cacheRead: 1000, cacheWrite: 0 }, { env: {} })).toEqual({
      ttlSeconds: 300,
      ttlKind: "estimated",
    });
  });

  it("calcula aquecimento negativo na 1a rodada fria e economia positiva com faixa de tier", () => {
    const model = anthropicModel();
    // 1a rodada fria: 10k cacheWrite a $2.5/M (base $2/M -> sobretaxa $0.005)
    const cold = computeCacheSavings(
      model,
      makeUsage({
        input: 500,
        cacheRead: 0,
        cacheWrite: 10_000,
        cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0.025, total: 0.028 },
      }),
    );
    expect(cold.cacheReadSavingsUsd).toBe(0);
    expect(cold.cacheWritePremiumUsd).toBeCloseTo(0.005, 8);
    expect(cold.cacheSavingsUsd).toBeCloseTo(-0.005, 8);

    // Rodada acima do tier 100k: rates.input=4, cacheRead=0.2 -> economia de 3.8/M * 120k = $0.456
    const warmTier = computeCacheSavings(
      model,
      makeUsage({
        input: 1000,
        cacheRead: 120_000,
        cacheWrite: 0,
        cost: { input: 0.004, output: 0.002, cacheRead: 0.024, cacheWrite: 0, total: 0.03 },
      }),
    );
    expect(warmTier.cacheReadSavingsUsd).toBeCloseTo(0.456, 8);
    expect(warmTier.cacheWritePremiumUsd).toBe(0);
    expect(warmTier.cacheSavingsUsd).toBeCloseTo(0.456, 8);
  });

  it("omite economia em modelos sem preco de tabela e gera payload completo", () => {
    const freeModel = { ...anthropicModel(), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    expect(
      computeCacheSavings(freeModel, makeUsage({ cacheRead: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } })),
    ).toEqual({});

    const at = new Date("2026-12-16T14:00:00.000Z");
    const payload = buildUsageUpdatePayload({
      provider: "anthropic",
      modelId: "claude-sonnet-5-5",
      model: anthropicModel(),
      usage: makeUsage({
        input: 500,
        output: 100,
        cacheRead: 10_000,
        cacheWrite: 2000,
        cacheWrite1h: 2000,
        cost: { input: 0.001, output: 0.001, cacheRead: 0.001, cacheWrite: 0.008, total: 0.011 },
      }),
      round: 2,
      at,
    });
    expect(payload).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      inputTokens: 12_500,
      outputTokens: 100,
      costUsd: 0.011,
      round: 2,
      cacheReadTokens: 10_000,
      cacheWriteTokens: 2000,
      cacheWrite1hTokens: 2000,
      cacheTtlSeconds: 3600,
      cacheExpiresAt: "2026-12-16T15:00:00.000Z",
      cacheTtlKind: "guaranteed",
    });
    expect(payload.cacheReadSavingsUsd).toBeCloseTo(0.019, 8);
    expect(payload.cacheWritePremiumUsd).toBeCloseTo(0.004, 8);
    expect(payload.cacheSavingsUsd).toBeCloseTo(0.015, 8);
  });

  it("marca a primeira chamada depois de uma compactacao e o gasto do resumo", () => {
    const base = { provider: "anthropic" as const, modelId: "claude-sonnet-5-5", model: anthropicModel(), usage: makeUsage(), round: 3 };

    expect(buildUsageUpdatePayload({ ...base, afterCompaction: true })).toMatchObject({ round: 3, afterCompaction: true });
    expect(buildUsageUpdatePayload({ ...base, purpose: "compaction", round: undefined })).toMatchObject({ purpose: "compaction" });
    // Sem marca, o payload e o de sempre: nenhum campo novo.
    const plain = buildUsageUpdatePayload(base);
    expect(plain).not.toHaveProperty("afterCompaction");
    expect(plain).not.toHaveProperty("purpose");
  });
});
