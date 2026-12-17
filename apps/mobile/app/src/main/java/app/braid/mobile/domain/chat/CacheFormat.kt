package app.braid.mobile.domain.chat

import app.braid.mobile.domain.request.CacheTtlKind
import app.braid.mobile.domain.request.TurnCacheSummary
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

data class CacheMetricRow(
    val label: String,
    val value: String,
)

data class CacheExpiryView(
    val text: String,
    val expired: Boolean,
    val active: Boolean,
)

private val BR_ZONE: ZoneId = ZoneId.of("America/Sao_Paulo")
private val CLOCK_BR: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss").withZone(BR_ZONE)

fun formatCacheTokens(value: Int): String = formatCacheTokens(value.toDouble())

fun formatCacheTokens(value: Double): String {
    if (value >= 1_000_000.0) {
        return "${String.format(Locale.US, "%.1f", value / 1_000_000.0).replace('.', ',')}M"
    }
    if (value >= 1_000.0) {
        return "${String.format(Locale.US, "%.1f", value / 1_000.0).replace('.', ',')}k"
    }
    return value.roundToInt().toString()
}

fun formatCachePercent(rate: Double): String = "${(rate * 100.0).roundToInt()}%"

fun formatUsd(
    value: Double,
    signed: Boolean = false,
): String {
    val absText = String.format(Locale.US, "%.4f", abs(value)).replace('.', ',')
    if (!signed) return "US$ $absText"
    val sign = if (value >= 0.0) "+" else "-"
    return "${sign}US$ $absText"
}

fun formatTtlDuration(seconds: Int): String {
    if (seconds >= 3600 && seconds % 3600 == 0) return "${seconds / 3600} h"
    if (seconds >= 60 && seconds % 60 == 0) return "${seconds / 60} min"
    return "$seconds s"
}

private fun formatCountdown(diffSeconds: Long): String {
    val s = maxOf(0L, diffSeconds)
    val h = s / 3600L
    val m = (s % 3600L) / 60L
    val sec = s % 60L
    if (h > 0L) return "${h}h ${m.toString().padStart(2, '0')}m"
    if (m > 0L) return "${m}m ${sec.toString().padStart(2, '0')}s"
    return "${sec}s"
}

private fun parseInstantOrNull(iso: String): Instant? =
    runCatching { OffsetDateTime.parse(iso).toInstant() }
        .recoverCatching { Instant.parse(iso) }
        .getOrNull()

private fun formatClockBr(instant: Instant): String = CLOCK_BR.format(instant)

fun formatCacheExpiry(
    cache: TurnCacheSummary,
    nowMs: Long,
    live: Boolean,
): CacheExpiryView {
    if (cache.ttlKind == null && cache.expiresAt == null && cache.ttlSeconds == null) {
        return CacheExpiryView(text = "Sem cache", expired = false, active = false)
    }
    val expiresAt = cache.expiresAt
    if (cache.ttlKind == CacheTtlKind.ProviderManaged || expiresAt == null) {
        return CacheExpiryView(text = "TTL dinâmico (provedor)", expired = false, active = false)
    }
    val expInstant = parseInstantOrNull(expiresAt) ?: return CacheExpiryView(text = expiresAt, expired = false, active = false)
    val diffSec = Math.floorDiv(expInstant.toEpochMilli() - nowMs, 1000L)
    val clock = formatClockBr(expInstant)
    val prefix = if (cache.ttlKind == CacheTtlKind.Estimated) "~" else ""
    val ttlLabel =
        if (cache.ttlSeconds != null) {
            val estPrefix = if (cache.ttlKind == CacheTtlKind.Estimated) "est. " else ""
            " ($estPrefix${formatTtlDuration(cache.ttlSeconds)})"
        } else {
            ""
        }
    if (diffSec > 0L && live) {
        return CacheExpiryView(text = "expira em $prefix${formatCountdown(diffSec)} ($clock)", expired = false, active = true)
    }
    if (diffSec <= 0L) {
        return CacheExpiryView(text = "expirado ($prefix$clock)", expired = true, active = false)
    }
    return CacheExpiryView(text = "expira às $prefix$clock$ttlLabel", expired = false, active = true)
}

fun formatCacheMetricsRows(
    cache: TurnCacheSummary,
    nowMs: Long,
    live: Boolean,
): List<CacheMetricRow> {
    val expiry = formatCacheExpiry(cache, nowMs, live)
    val ttlValue =
        when {
            cache.ttlKind == CacheTtlKind.ProviderManaged -> "Dinâmico (provedor)"
            cache.ttlSeconds != null -> {
                val kindText = if (cache.ttlKind == CacheTtlKind.Guaranteed) "garantido" else "estimado"
                "${formatTtlDuration(cache.ttlSeconds)} ($kindText)"
            }
            else -> "Sem cache"
        }

    val readHitPart = cache.hitRate?.let { " (${formatCachePercent(it)})" }.orEmpty()
    val write1hPart =
        if (cache.cacheWrite1hTokens > 0) " (${formatCacheTokens(cache.cacheWrite1hTokens)} em 1h)" else ""
    val savingsText =
        cache.savingsUsd?.let { savings ->
            val warming = if (savings < 0.0) " (aquecimento)" else ""
            "${formatUsd(savings, signed = true)}$warming"
        } ?: "—"

    return listOf(
        CacheMetricRow(label = "Rodadas", value = cache.rounds.toString()),
        CacheMetricRow(label = "Cache lido", value = "${formatCacheTokens(cache.cacheReadTokens)}$readHitPart"),
        CacheMetricRow(label = "Cache gravado", value = "${formatCacheTokens(cache.cacheWriteTokens)}$write1hPart"),
        CacheMetricRow(label = "Em cache (última)", value = formatCacheTokens(cache.cachedTokens)),
        CacheMetricRow(label = "Entrada nova", value = formatCacheTokens(cache.uncachedInputTokens)),
        CacheMetricRow(label = "Entrada total", value = formatCacheTokens(cache.inputTokens)),
        CacheMetricRow(label = "Saída", value = formatCacheTokens(cache.outputTokens)),
        CacheMetricRow(label = "Custo", value = formatUsd(cache.costUsd)),
        CacheMetricRow(
            label = "Economia leitura",
            value = cache.readSavingsUsd?.let { formatUsd(it) } ?: "—",
        ),
        CacheMetricRow(
            label = "Sobretaxa escrita",
            value = cache.writePremiumUsd?.let { formatUsd(it) } ?: "—",
        ),
        CacheMetricRow(label = "Economia líquida", value = savingsText),
        CacheMetricRow(label = "Retenção / TTL", value = ttlValue),
        CacheMetricRow(label = "Expiração", value = expiry.text),
    )
}

fun formatCacheLine(
    cache: TurnCacheSummary,
    nowMs: Long,
    live: Boolean,
): String {
    if (cache.cacheReadTokens == 0 && cache.cacheWriteTokens == 0) {
        val cost = if (cache.costUsd > 0.0) " · ${formatUsd(cache.costUsd)}" else ""
        return "Sem cache · ${formatCacheTokens(cache.inputTokens)} entrada · ${formatCacheTokens(cache.outputTokens)} saída$cost"
    }
    val expiry = formatCacheExpiry(cache, nowMs, live)
    val baseTokens = if (cache.cachedTokens > 0) cache.cachedTokens else cache.cacheReadTokens + cache.cacheWriteTokens
    val hitPart = cache.hitRate?.let { " (${formatCachePercent(it)} acerto)" }.orEmpty()
    val savingsPart = cache.savingsUsd?.let { " · economia ${formatUsd(it, signed = true)}" }.orEmpty()
    val statePrefix =
        when {
            expiry.expired -> "Cache expirado"
            cache.ttlKind == CacheTtlKind.ProviderManaged -> "Cache dinâmico"
            else -> "Cache ativo"
        }
    return "$statePrefix · ${formatCacheTokens(baseTokens)} em cache$hitPart$savingsPart · ${expiry.text}"
}
