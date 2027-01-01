import type { Api, Model, Usage } from "./pi";

export type CacheRetention = "none" | "short" | "long";
export type CacheTtlKind = "guaranteed" | "estimated" | "provider_managed";

export interface CacheTtlInfo {
  ttlSeconds?: number;
  ttlKind: CacheTtlKind;
}

export interface CacheSavingsInfo {
  cacheSavingsUsd?: number;
  cacheReadSavingsUsd?: number;
  cacheWritePremiumUsd?: number;
}

/** As chamadas que gastam numa execucao sem serem rodada do agente: o resumo de uma compactacao e o titulo da conversa. */
export type UsagePurpose = "compaction" | "title";

export interface UsageUpdatePayload<P extends string = string> {
  provider: P;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  round?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
  cacheSavingsUsd?: number;
  cacheReadSavingsUsd?: number;
  cacheWritePremiumUsd?: number;
  cacheTtlSeconds?: number;
  cacheExpiresAt?: string;
  cacheTtlKind?: CacheTtlKind;
  /** O que a chamada fez, quando nao e um turno do agente: conta nos totais, mas nao e uma rodada. */
  purpose?: UsagePurpose;
  /** E a primeira chamada depois de uma compactacao: o prompt mudou, entao ela le menos do cache e escreve mais. */
  afterCompaction?: true;
}

type CacheUsageInput = Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h" | "cost">;

/** Resolve a retencao de cache efetiva segundo o parametro explicito ou `PI_CACHE_RETENTION`. */
export function resolveCacheRetention(
  cacheRetention?: CacheRetention,
  env: Readonly<Record<string, string | undefined>> = process.env,
): CacheRetention {
  if (cacheRetention) return cacheRetention;
  return env.PI_CACHE_RETENTION === "long" ? "long" : "short";
}

/** Determina o TTL e a garantia do cache de prompt para uma chamada ao modelo que leu ou gravou cache. */
export function resolveCacheTtl(
  model: Pick<Model<Api>, "id" | "api" | "provider" | "promptCache" | "compat"> | undefined,
  usage: Pick<CacheUsageInput, "cacheRead" | "cacheWrite" | "cacheWrite1h">,
  options?: { cacheRetention?: CacheRetention; env?: Readonly<Record<string, string | undefined>> },
): CacheTtlInfo | undefined {
  if (usage.cacheRead === 0 && usage.cacheWrite === 0) return undefined;
  const retention = resolveCacheRetention(options?.cacheRetention, options?.env);
  if (retention === "none") return undefined;
  if (!model) return { ttlKind: "provider_managed" };

  if (model.api === "anthropic-messages") {
    if ((usage.cacheWrite1h ?? 0) > 0) return { ttlSeconds: 3600, ttlKind: "guaranteed" };
    const seconds = model.promptCache?.[retention] ?? (retention === "long" ? 3600 : 300);
    return { ttlSeconds: seconds, ttlKind: "guaranteed" };
  }

  if (model.provider === "openai" || model.api === "openai-responses" || model.api === "openai-codex-responses") {
    const compat = model.compat as
      | { supportsLongCacheRetention?: boolean; supportsExplicitPromptCacheMode?: boolean }
      | undefined;
    if (retention === "long" && compat?.supportsLongCacheRetention !== false) {
      return {
        ttlSeconds: compat?.supportsExplicitPromptCacheMode ? 1800 : 86400,
        ttlKind: "estimated",
      };
    }
    return { ttlSeconds: 300, ttlKind: "estimated" };
  }

  if (model.provider === "openrouter") {
    const compat = model.compat as { cacheControlFormat?: string } | undefined;
    if (model.id.startsWith("anthropic/") || compat?.cacheControlFormat === "anthropic") {
      return { ttlSeconds: retention === "long" ? 3600 : 300, ttlKind: "estimated" };
    }
    return { ttlKind: "provider_managed" };
  }

  const known = model.promptCache?.[retention];
  if (known !== undefined) return { ttlSeconds: known, ttlKind: "estimated" };
  return { ttlKind: "provider_managed" };
}

/** Calcula a economia liquida, economia de leitura e sobretaxa de escrita usando a mesma faixa de preco do pi-ai. */
export function computeCacheSavings(
  model: Pick<Model<Api>, "cost"> | undefined,
  usage: Pick<CacheUsageInput, "input" | "cacheRead" | "cacheWrite" | "cost">,
): CacheSavingsInfo {
  if (!model || (usage.cacheRead === 0 && usage.cacheWrite === 0)) return {};
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  let rates = model.cost;
  let matchedThreshold = -1;
  for (const tier of model.cost.tiers ?? []) {
    if (inputTokens > tier.inputTokensAbove && tier.inputTokensAbove > matchedThreshold) {
      rates = tier;
      matchedThreshold = tier.inputTokensAbove;
    }
  }
  if (rates.input <= 0) return {};

  const readSavingsUsd = Math.max(0, (usage.cacheRead * (rates.input - rates.cacheRead)) / 1_000_000);
  const writeBaseUsd = (usage.cacheWrite * rates.input) / 1_000_000;
  const writePremiumUsd = Math.max(0, usage.cost.cacheWrite - writeBaseUsd);
  const netSavingsUsd = readSavingsUsd - writePremiumUsd;
  return {
    cacheSavingsUsd: netSavingsUsd,
    cacheReadSavingsUsd: readSavingsUsd,
    cacheWritePremiumUsd: writePremiumUsd,
  };
}

export interface BuildUsageUpdateInput<P extends string = string> {
  provider: P;
  modelId: string;
  model?: Pick<Model<Api>, "id" | "api" | "provider" | "cost" | "promptCache" | "compat">;
  usage: CacheUsageInput;
  round?: number;
  purpose?: UsagePurpose;
  afterCompaction?: boolean;
  at?: Date;
  cacheRetention?: CacheRetention;
  env?: Readonly<Record<string, string | undefined>>;
}

/** Monta o payload completo de uma atualizacao `usage` para o log da execucao. */
export function buildUsageUpdatePayload<P extends string = string>(
  input: BuildUsageUpdateInput<P>,
): UsageUpdatePayload<P> {
  const { provider, modelId, model, usage, round, cacheRetention, env, purpose, afterCompaction } = input;
  const at = input.at ?? new Date();
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  const ttl = resolveCacheTtl(model, usage, { cacheRetention, env });
  const savings = computeCacheSavings(model, usage);
  const cacheExpiresAt =
    ttl?.ttlSeconds !== undefined ? new Date(at.getTime() + ttl.ttlSeconds * 1000).toISOString() : undefined;

  return {
    provider,
    model: modelId,
    inputTokens,
    outputTokens: usage.output,
    costUsd: usage.cost.total,
    ...(round !== undefined ? { round } : {}),
    ...(purpose ? { purpose } : {}),
    ...(afterCompaction ? { afterCompaction: true } : {}),
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    ...((usage.cacheWrite1h ?? 0) > 0 ? { cacheWrite1hTokens: usage.cacheWrite1h } : {}),
    ...(savings.cacheSavingsUsd !== undefined ? { cacheSavingsUsd: savings.cacheSavingsUsd } : {}),
    ...(savings.cacheReadSavingsUsd !== undefined ? { cacheReadSavingsUsd: savings.cacheReadSavingsUsd } : {}),
    ...(savings.cacheWritePremiumUsd !== undefined ? { cacheWritePremiumUsd: savings.cacheWritePremiumUsd } : {}),
    ...(ttl?.ttlSeconds !== undefined ? { cacheTtlSeconds: ttl.ttlSeconds } : {}),
    ...(cacheExpiresAt !== undefined ? { cacheExpiresAt } : {}),
    ...(ttl ? { cacheTtlKind: ttl.ttlKind } : {}),
  };
}
