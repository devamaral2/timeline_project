import type { TurnCacheSummaryDto } from "@repo/contracts";

export interface CacheMetricRow {
  label: string;
  value: string;
}

export interface CacheExpiryView {
  text: string;
  expired: boolean;
  active: boolean;
}

const clockBr = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "America/Sao_Paulo",
});

export function formatCacheTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(".", ",")}k`;
  return String(Math.round(value));
}

export function formatCachePercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

export function formatUsd(value: number, signed = false): string {
  const abs = Math.abs(value).toFixed(4).replace(".", ",");
  if (!signed) return `US$ ${abs}`;
  return `${value >= 0 ? "+" : "-"}US$ ${abs}`;
}

export function formatTtlDuration(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

function formatCountdown(diffSeconds: number): string {
  const s = Math.max(0, Math.floor(diffSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

function formatClockBr(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : clockBr.format(parsed);
}

export function formatCacheExpiry(
  cache: Pick<TurnCacheSummaryDto, "expiresAt" | "ttlSeconds" | "ttlKind">,
  nowMs: number,
  live: boolean,
): CacheExpiryView {
  if (!cache.ttlKind && !cache.expiresAt && cache.ttlSeconds === undefined) {
    return { text: "Sem cache", expired: false, active: false };
  }
  if (cache.ttlKind === "provider_managed" || !cache.expiresAt) {
    return { text: "TTL dinâmico (provedor)", expired: false, active: false };
  }
  const expMs = Date.parse(cache.expiresAt);
  if (Number.isNaN(expMs)) {
    return { text: cache.expiresAt, expired: false, active: false };
  }
  const diffSec = Math.floor((expMs - nowMs) / 1000);
  const clock = formatClockBr(cache.expiresAt);
  const prefix = cache.ttlKind === "estimated" ? "~" : "";
  const ttlLabel =
    cache.ttlSeconds !== undefined
      ? ` (${cache.ttlKind === "estimated" ? "est. " : ""}${formatTtlDuration(cache.ttlSeconds)})`
      : "";
  if (diffSec > 0 && live) {
    return { text: `expira em ${prefix}${formatCountdown(diffSec)} (${clock})`, expired: false, active: true };
  }
  if (diffSec <= 0) {
    return { text: `expirado (${prefix}${clock})`, expired: true, active: false };
  }
  return { text: `expira às ${prefix}${clock}${ttlLabel}`, expired: false, active: true };
}

export function formatCacheMetricsRows(cache: TurnCacheSummaryDto, nowMs: number, live: boolean): CacheMetricRow[] {
  const expiry = formatCacheExpiry(cache, nowMs, live);
  const ttlValue =
    cache.ttlKind === "provider_managed"
      ? "Dinâmico (provedor)"
      : cache.ttlSeconds !== undefined
        ? `${formatTtlDuration(cache.ttlSeconds)} (${cache.ttlKind === "guaranteed" ? "garantido" : "estimado"})`
        : "Sem cache";

  return [
    { label: "Rodadas", value: String(cache.rounds) },
    {
      label: "Cache lido",
      value: `${formatCacheTokens(cache.cacheReadTokens)}${cache.hitRate !== undefined ? ` (${formatCachePercent(cache.hitRate)})` : ""}`,
    },
    {
      label: "Cache gravado",
      value: `${formatCacheTokens(cache.cacheWriteTokens)}${cache.cacheWrite1hTokens > 0 ? ` (${formatCacheTokens(cache.cacheWrite1hTokens)} em 1h)` : ""}`,
    },
    { label: "Em cache (última)", value: formatCacheTokens(cache.cachedTokens) },
    { label: "Entrada nova", value: formatCacheTokens(cache.uncachedInputTokens) },
    { label: "Entrada total", value: formatCacheTokens(cache.inputTokens) },
    { label: "Saída", value: formatCacheTokens(cache.outputTokens) },
    { label: "Custo", value: formatUsd(cache.costUsd) },
    { label: "Economia leitura", value: cache.readSavingsUsd !== undefined ? formatUsd(cache.readSavingsUsd) : "—" },
    { label: "Sobretaxa escrita", value: cache.writePremiumUsd !== undefined ? formatUsd(cache.writePremiumUsd) : "—" },
    {
      label: "Economia líquida",
      value:
        cache.savingsUsd !== undefined
          ? `${formatUsd(cache.savingsUsd, true)}${cache.savingsUsd < 0 ? " (aquecimento)" : ""}`
          : "—",
    },
    { label: "Retenção / TTL", value: ttlValue },
    { label: "Expiração", value: expiry.text },
  ];
}

export function formatCacheLine(cache: TurnCacheSummaryDto, nowMs: number, live: boolean): string {
  if (cache.cacheReadTokens === 0 && cache.cacheWriteTokens === 0) {
    const cost = cache.costUsd > 0 ? ` · ${formatUsd(cache.costUsd)}` : "";
    return `Sem cache · ${formatCacheTokens(cache.inputTokens)} entrada · ${formatCacheTokens(cache.outputTokens)} saída${cost}`;
  }
  const expiry = formatCacheExpiry(cache, nowMs, live);
  const baseTokens = cache.cachedTokens > 0 ? cache.cachedTokens : cache.cacheReadTokens + cache.cacheWriteTokens;
  const hitPart = cache.hitRate !== undefined ? ` (${formatCachePercent(cache.hitRate)} acerto)` : "";
  const savingsPart = cache.savingsUsd !== undefined ? ` · economia ${formatUsd(cache.savingsUsd, true)}` : "";
  const statePrefix = expiry.expired
    ? "Cache expirado"
    : cache.ttlKind === "provider_managed"
      ? "Cache dinâmico"
      : "Cache ativo";
  return `${statePrefix} · ${formatCacheTokens(baseTokens)} em cache${hitPart}${savingsPart} · ${expiry.text}`;
}
