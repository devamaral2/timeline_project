package app.braid.mobile.domain.artifact

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale
import kotlin.math.floor

/*
 * Os números de um treino do relógio (ADR 0035) que a linha da lista de Artefatos mostra, como
 * `view/workout-session.ts` de `packages/generative-ui`, conferidos contra as fixtures `workout-session`. A tela do
 * treino vem pronta em `view`.
 */

private const val SECONDS_PER_HOUR = 3600L
private const val SECONDS_PER_MINUTE = 60L
private const val METERS_PER_KILOMETRE = 1000.0

private val brazilianSymbols = DecimalFormatSymbols(Locale.forLanguageTag("pt-BR"))

/** `Math.round` do JavaScript: a metade sobe. */
private fun roundHalfUp(value: Double): Double = floor(value + 0.5)

/** O `Intl.NumberFormat` do web com as casas fixas: o valor mais curto que identifica o double, a metade para longe do zero. */
private fun fixedDecimals(
    value: Double,
    places: Int,
): String {
    val rounded = BigDecimal(value.toString()).setScale(places, RoundingMode.HALF_UP)
    return DecimalFormat("#,##0.${"0".repeat(places)}", brazilianSymbols).format(rounded)
}

private fun twoDecimals(value: Double): String = fixedDecimals(value, 2)

/** "1:13:17" ou "26:55". */
fun workoutClock(totalSeconds: Double): String {
    val total = roundHalfUp(totalSeconds).toLong().coerceAtLeast(0)
    val hours = total / SECONDS_PER_HOUR
    val minutes = total % SECONDS_PER_HOUR / SECONDS_PER_MINUTE
    val seconds = (total % SECONDS_PER_MINUTE).toString().padStart(2, '0')
    return if (hours != 0L) "$hours:${minutes.toString().padStart(2, '0')}:$seconds" else "$minutes:$seconds"
}

fun workoutKilometres(meters: Double): String = twoDecimals(meters / METERS_PER_KILOMETRE)

/** O ritmo em segundos por km; `null` sem distância. */
fun workoutPaceSeconds(
    meters: Double?,
    seconds: Double,
): Long? = meters?.takeIf { it > 0 }?.let { roundHalfUp(seconds / (it / METERS_PER_KILOMETRE)).toLong() }
