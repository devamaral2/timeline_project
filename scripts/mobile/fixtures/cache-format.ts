/**
 * Fixtures da formatação de cache de turno: as saídas do formatador web (`apps/web/src/lib/agent-chat/cache-format.ts`)
 * e payloads validados por `turnCacheSummarySchema`, conferidas pela porta Kotlin em `CacheFormatTest`.
 */
import { turnCacheSummarySchema } from "../../../packages/contracts/src/schemas";
import {
  formatCacheExpiry,
  formatCacheLine,
  formatCacheMetricsRows,
  formatCachePercent,
  formatCacheTokens,
  formatTtlDuration,
  formatUsd,
} from "../../../apps/web/src/lib/agent-chat/cache-format";

const NOW_ISO = "2026-12-16T15:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

const activeGuaranteed = turnCacheSummarySchema.parse({
  rounds: 2,
  inputTokens: 12000,
  uncachedInputTokens: 2000,
  outputTokens: 650,
  cacheReadTokens: 8000,
  cacheWriteTokens: 2000,
  cacheWrite1hTokens: 2000,
  cachedTokens: 10000,
  hitRate: 0.6667,
  costUsd: 0.045,
  savingsUsd: 0.0185,
  readSavingsUsd: 0.0225,
  writePremiumUsd: 0.004,
  ttlSeconds: 3600,
  expiresAt: "2026-12-16T16:00:00.000Z",
  ttlKind: "guaranteed",
});

const expiredEstimated = turnCacheSummarySchema.parse({
  rounds: 1,
  inputTokens: 5000,
  uncachedInputTokens: 2500,
  outputTokens: 300,
  cacheReadTokens: 0,
  cacheWriteTokens: 2500,
  cacheWrite1hTokens: 0,
  cachedTokens: 2500,
  hitRate: 0,
  costUsd: 0.012,
  savingsUsd: -0.0031,
  readSavingsUsd: 0,
  writePremiumUsd: 0.0031,
  ttlSeconds: 300,
  expiresAt: "2026-12-16T14:55:00.000Z",
  ttlKind: "estimated",
});

const providerManaged = turnCacheSummarySchema.parse({
  rounds: 3,
  inputTokens: 1500000,
  uncachedInputTokens: 300000,
  outputTokens: 1200,
  cacheReadTokens: 1200000,
  cacheWriteTokens: 0,
  cacheWrite1hTokens: 0,
  cachedTokens: 1200000,
  hitRate: 0.8,
  costUsd: 0.42,
  savingsUsd: 1.08,
  readSavingsUsd: 1.08,
  writePremiumUsd: 0,
  ttlKind: "provider_managed",
});

const noCache = turnCacheSummarySchema.parse({
  rounds: 1,
  inputTokens: 450,
  uncachedInputTokens: 450,
  outputTokens: 120,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  cacheWrite1hTokens: 0,
  cachedTokens: 0,
  hitRate: 0,
  costUsd: 0.0025,
});

const CASES = {
  activeGuaranteed,
  expiredEstimated,
  providerManaged,
  noCache,
} as const;

export function cacheFormatFixtures() {
  const cases = Object.fromEntries(
    Object.entries(CASES).map(([name, summary]) => [
      name,
      {
        summary,
        expiryLive: formatCacheExpiry(summary, NOW_MS, true),
        expiryStatic: formatCacheExpiry(summary, NOW_MS, false),
        rowsLive: formatCacheMetricsRows(summary, NOW_MS, true),
        rowsStatic: formatCacheMetricsRows(summary, NOW_MS, false),
        lineLive: formatCacheLine(summary, NOW_MS, true),
        lineStatic: formatCacheLine(summary, NOW_MS, false),
      },
    ]),
  );

  return {
    "cache-format": {
      nowMs: NOW_MS,
      tokens: [0, 450, 1250, 10000, 1250000].map((v) => ({ value: v, text: formatCacheTokens(v) })),
      percents: [0, 0.254, 0.6667, 1].map((v) => ({ value: v, text: formatCachePercent(v) })),
      usds: [
        { value: 0, signed: false, text: formatUsd(0, false) },
        { value: 0.0185, signed: true, text: formatUsd(0.0185, true) },
        { value: -0.0031, signed: true, text: formatUsd(-0.0031, true) },
        { value: 1.08, signed: false, text: formatUsd(1.08, false) },
      ],
      ttls: [45, 300, 3600].map((v) => ({ seconds: v, text: formatTtlDuration(v) })),
      cases,
    },
  };
}
