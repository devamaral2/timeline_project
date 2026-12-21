package app.braid.mobile.domain.accesskey

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Port do `lib/access-keys/labels.ts` do web: os textos de uma chave na lista, no fuso de quem olha. */

private val DAY = DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)
private val TIME = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)

private fun day(
    instant: Instant,
    zone: ZoneId,
): String = DAY.format(instant.atZone(zone))

/** A validade que a pessoa pode escolher (`ACCESS_KEY_VALIDITY_OPTIONS`), na ordem da tela; a primeira é a padrão. */
enum class AccessKeyValidity(
    val value: String,
    val label: String,
    /** `null` não vence. */
    val days: Int?,
) {
    Never("never", "Não vence", null),
    ThirtyDays("30-days", "30 dias", 30),
    NinetyDays("90-days", "90 dias", 90),
    OneYear("1-year", "1 ano", 365),
}

/** A data em que vence uma chave criada agora e válida por [days] dias, com os milissegundos do web. */
fun accessKeyExpiry(
    days: Int?,
    now: Instant,
): Instant? = days?.let { now.plus(it.toLong(), ChronoUnit.DAYS).truncatedTo(ChronoUnit.MILLIS) }

fun isAccessKeyExpired(
    expiresAt: Instant?,
    now: Instant,
): Boolean = expiresAt != null && expiresAt <= now

fun accessKeyExpiryLabel(
    expiresAt: Instant?,
    now: Instant,
    zone: ZoneId,
): String {
    if (expiresAt == null) return AccessKeyValidity.Never.label
    val prefix = if (isAccessKeyExpired(expiresAt, now)) "Vencida em" else "Vale até"
    return "$prefix ${day(expiresAt, zone)}"
}

fun accessKeyLastUsedLabel(
    lastUsedAt: Instant?,
    zone: ZoneId,
): String {
    if (lastUsedAt == null) return "Nunca usada"
    return "Último uso: ${day(lastUsedAt, zone)} às ${TIME.format(lastUsedAt.atZone(zone))}"
}

fun accessKeyCreatedLabel(
    createdAt: Instant,
    zone: ZoneId,
): String = "Criada em ${day(createdAt, zone)}"
