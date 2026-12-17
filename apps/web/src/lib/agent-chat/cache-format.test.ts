import type { TurnCacheSummaryDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import { formatCacheExpiry, formatCacheLine, formatCacheMetricsRows, formatCacheTokens, formatUsd } from "./cache-format";

const sample: TurnCacheSummaryDto = {
  rounds: 2,
  inputTokens: 25_000,
  uncachedInputTokens: 3_000,
  outputTokens: 350,
  cacheReadTokens: 14_200,
  cacheWriteTokens: 7_800,
  cacheWrite1hTokens: 7_800,
  cachedTokens: 22_000,
  hitRate: 14_200 / 25_000,
  costUsd: 0.0215,
  savingsUsd: 0.0145,
  readSavingsUsd: 0.0269,
  writePremiumUsd: 0.0124,
  ttlSeconds: 3600,
  expiresAt: "2026-12-16T18:00:00.000Z",
  ttlKind: "guaranteed",
};

describe("cache-format", () => {
  it("formata tokens, moeda e expiracao ao vivo vs expirado", () => {
    expect(formatCacheTokens(850)).toBe("850");
    expect(formatCacheTokens(14_200)).toBe("14,2k");
    expect(formatCacheTokens(1_500_000)).toBe("1,5M");
    expect(formatUsd(0.0245)).toBe("US$ 0,0245");
    expect(formatUsd(-0.006, true)).toBe("-US$ 0,0060");

    const nowActive = Date.parse("2026-12-16T17:55:48.000Z");
    expect(formatCacheExpiry(sample, nowActive, true)).toEqual({
      text: "expira em 4m 12s (15:00:00)",
      expired: false,
      active: true,
    });

    const nowExpired = Date.parse("2026-12-16T18:00:05.000Z");
    expect(formatCacheExpiry(sample, nowExpired, true)).toEqual({
      text: "expirado (15:00:00)",
      expired: true,
      active: false,
    });
  });

  it("gera todas as linhas de metricas e o resumo de uma linha", () => {
    const nowActive = Date.parse("2026-12-16T17:55:48.000Z");
    const rows = formatCacheMetricsRows(sample, nowActive, true);
    expect(rows.map((r) => r.label)).toEqual([
      "Rodadas",
      "Cache lido",
      "Cache gravado",
      "Em cache (última)",
      "Entrada nova",
      "Entrada total",
      "Saída",
      "Custo",
      "Economia leitura",
      "Sobretaxa escrita",
      "Economia líquida",
      "Retenção / TTL",
      "Expiração",
    ]);
    expect(formatCacheLine(sample, nowActive, true)).toBe(
      "Cache ativo · 22,0k em cache (57% acerto) · economia +US$ 0,0145 · expira em 4m 12s (15:00:00)",
    );
  });

  it("trata TTL dinamico e ausencia de cache", () => {
    const dynamic: TurnCacheSummaryDto = {
      rounds: 1,
      inputTokens: 10_000,
      uncachedInputTokens: 1_600,
      outputTokens: 200,
      cacheReadTokens: 8_400,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
      cachedTokens: 8_400,
      hitRate: 0.84,
      costUsd: 0.01,
      savingsUsd: 0.011,
      ttlKind: "provider_managed",
    };
    expect(formatCacheLine(dynamic, 0, true)).toContain("TTL dinâmico (provedor)");

    const noCache: TurnCacheSummaryDto = {
      rounds: 1,
      inputTokens: 1200,
      uncachedInputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
      cachedTokens: 0,
      hitRate: 0,
      costUsd: 0.0012,
    };
    expect(formatCacheLine(noCache, 0, true)).toBe("Sem cache · 1,2k entrada · 300 saída · US$ 0,0012");
  });
});
