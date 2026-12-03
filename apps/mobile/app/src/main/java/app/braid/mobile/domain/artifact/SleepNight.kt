package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.time.MINUTES_PER_HOUR
import app.braid.mobile.domain.time.MONTHS_LONG
import app.braid.mobile.domain.timeline.shiftDayKey
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.floor

/** Os estágios da noite, na ordem fixa em que o detalhe os mostra. */
enum class SleepStage(
    /** A chave do estágio no web (`SleepStageKey`). */
    val code: String,
    val label: String,
) {
    Deep("deep", "Profundo"),
    Light("light", "Leve"),
    Rem("rem", "REM"),
    Awake("awake", "Acordado"),
}

/** Um estágio informado: os [minutes] (a largura do trecho da barra), o [percent] da soma dos estágios e a [duration] escrita. */
data class SleepStageShare(
    val stage: SleepStage,
    val minutes: Double,
    val percent: Int,
    val duration: String,
) {
    val name: String get() = stage.label
}

/** A chave estável de um sinal (`SleepSignalKey` do web): quem decide o que mostrar junto dele usa a chave, nunca o rótulo. */
enum class SleepSignalKey(
    val code: String,
) {
    Bedtime("bedtime"),
    WakeTime("wakeTime"),
    RestingHeartRate("restingHeartRate"),
    Awakenings("awakenings"),
}

/** Um sinal da noite: a [key] estável, o nome e o valor já escrito ("52 bpm"). */
data class SleepSignal(
    val key: SleepSignalKey,
    val name: String,
    val value: String,
)

/**
 * As duas seções que o sono enriquecido ganha no detalhe (`SleepNight.tsx` do web). Cada uma só existe com ao menos um
 * campo informado (os estágios, com minutos somando mais de zero); o registro antigo, só com tempo e nota, não tem nenhuma.
 */
data class SleepNight(
    val stages: List<SleepStageShare>,
    val signals: List<SleepSignal>,
) {
    val showsStages: Boolean get() = stages.isNotEmpty()
    val showsSignals: Boolean get() = signals.isNotEmpty()
}

/** Os minutos de cada estágio na ordem fixa da noite; `null` quando a noite não o informa. */
private fun stageMinutesOf(data: SleepData): List<Pair<SleepStage, Double?>> =
    listOf(
        SleepStage.Deep to data.deepMinutes,
        SleepStage.Light to data.lightMinutes,
        SleepStage.Rem to data.remMinutes,
        SleepStage.Awake to data.awakeMinutes,
    )

fun sleepNightOf(data: SleepData): SleepNight {
    val informed = stageMinutesOf(data).mapNotNull { (stage, minutes) -> minutes?.let { stage to it } }
    val total = informed.sumOf { it.second }
    // Todos os estágios informados em zero: não há o que dividir, então não há seção.
    val stages =
        if (total > 0) {
            informed.map { (stage, minutes) ->
                // `Math.round` do JavaScript: a metade sobe.
                val percent = floor(minutes / total * PERCENT + HALF).toInt()
                SleepStageShare(stage, minutes, percent, formatMinutes(minutes))
            }
        } else {
            emptyList()
        }
    val signals =
        listOfNotNull(
            data.bedtime?.let { SleepSignal(SleepSignalKey.Bedtime, "Deitou", it) },
            data.wakeTime?.let { SleepSignal(SleepSignalKey.WakeTime, "Acordou", it) },
            data.restingHeartRateBpm?.let { SleepSignal(SleepSignalKey.RestingHeartRate, "FC de repouso", "${plainNumber(it)} bpm") },
            data.awakenings?.let { SleepSignal(SleepSignalKey.Awakenings, "Despertares", it.toString()) },
        )
    return SleepNight(stages, signals)
}

private const val PERCENT = 100.0
private const val HALF = 0.5

/** O número como o web o escreve: inteiro sem casas, decimal com ponto (o `${n}` do JavaScript). */
internal fun plainNumber(value: Double): String = if (value == floor(value)) value.toLong().toString() else value.toString()

/** O estágio que mudou: a direção e os dois valores da pílula ("↑ 29 → 48 min"). */
data class SleepStageDelta(
    val stage: SleepStage,
    val text: String,
)

/**
 * O que o detalhe do Sono mostra além da noite (`SleepComparison` de `lib/artifacts/sleep-night.ts`): o título e, havendo
 * noite anterior, o comparativo. As pílulas e os valores anteriores são neutros: não dizem se subir é bom ou ruim.
 */
data class SleepComparison(
    /** "Quarta, 2 de dezembro · 01:44 → 05:01", só com as partes informadas; `null` na noite sem data nem horários. */
    val title: String?,
    /** Os estágios informados nas duas noites que mudaram 5 min ou mais, na ordem da noite. */
    val stageDeltas: List<SleepStageDelta>,
    /** "ontem" ou "em DD/MM"; `null` sem noite anterior. */
    val previousLabel: String?,
    /** "ontem: 72 bpm" ou "em 28/11: 72 bpm"; `null` quando a anterior não informa a FC de repouso. */
    val previousHeartRate: String?,
    /** "ontem: 7"; `null` quando a anterior não informa os despertares. */
    val previousAwakenings: String?,
    /** "Comparando com 01/12 (3h 19min, nota 40)."; `null` sem noite anterior. */
    val sentence: String?,
) {
    /** A pílula do [stage], se ele mudou o bastante. */
    fun deltaOf(stage: SleepStage): String? = stageDeltas.firstOrNull { it.stage == stage }?.text
}

/** A menor mudança, em minutos, que um estágio precisa ter entre as duas noites para ganhar a pílula. */
private const val STAGE_DELTA_MIN_MINUTES = 5.0

private val WEEKDAYS = listOf("Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado")

/** "Quarta, 2 de dezembro" a partir de `AAAA-MM-DD`, sem fuso: a data é o dia civil em que a pessoa acordou. */
private fun longDateOf(date: String): String {
    val parsed = LocalDate.parse(date)
    // `DayOfWeek` conta de segunda (1) a domingo (7); a lista começa no domingo.
    return "${WEEKDAYS[parsed.dayOfWeek.value % WEEKDAYS.size]}, ${parsed.dayOfMonth} de ${MONTHS_LONG[parsed.monthValue - 1]}"
}

/** "28/11" a partir de `AAAA-MM-DD`. */
private fun shortDateOf(date: String): String {
    val (_, month, day) = date.split("-")
    return "$day/$month"
}

/** A janela de sono: "01:44 → 05:01" com os dois horários; com um só, diz qual deles. */
private fun windowOf(data: SleepData): String? {
    val bedtime = data.bedtime
    val wakeTime = data.wakeTime
    return when {
        bedtime != null && wakeTime != null -> "$bedtime → $wakeTime"
        bedtime != null -> "deitou $bedtime"
        wakeTime != null -> "acordou $wakeTime"
        else -> null
    }
}

/** "3h 19min", "45min", "7h": a duração da frase de comparação. */
private fun compactDuration(total: Double): String {
    val minutes = floor(total + HALF).toInt().coerceAtLeast(0)
    val hours = minutes / MINUTES_PER_HOUR
    val rest = minutes % MINUTES_PER_HOUR
    return when {
        hours == 0 -> "${rest}min"
        rest == 0 -> "${hours}h"
        else -> "${hours}h ${rest}min"
    }
}

/** "29 → 48 min" quando os dois lados cabem na hora; senão cada lado com a unidade ("1 h 39 → 1 h 44"). */
private fun stageValuesText(
    previous: Double,
    current: Double,
): String {
    val before = floor(previous + HALF).toInt()
    val now = floor(current + HALF).toInt()
    if (before < MINUTES_PER_HOUR && now < MINUTES_PER_HOUR) return "$before → $now min"
    return "${formatMinutes(previous)} → ${formatMinutes(current)}"
}

/**
 * O título e, havendo noite anterior, o comparativo (`sleepComparisonOf` do web). Sem `date` na noite não há comparativo
 * (o rótulo "ontem" e a frase dependem dela); o título sai com o que a noite tiver.
 */
fun sleepComparisonOf(
    data: SleepData,
    previous: SleepPreviousNight?,
): SleepComparison {
    val title = listOfNotNull(data.date?.let(::longDateOf), windowOf(data)).joinToString(" · ").ifEmpty { null }
    val date = data.date
    if (previous == null || date == null) return SleepComparison(title, emptyList(), null, null, null, null)

    val before = stageMinutesOf(previous.data).toMap()
    val deltas =
        stageMinutesOf(data).mapNotNull { (stage, now) ->
            val then = before[stage]
            if (now == null || then == null || abs(now - then) < STAGE_DELTA_MIN_MINUTES) return@mapNotNull null
            SleepStageDelta(stage, "${if (now > then) "↑" else "↓"} ${stageValuesText(then, now)}")
        }
    val label = if (previous.date == shiftDayKey(date, -1)) "ontem" else "em ${shortDateOf(previous.date)}"
    val night = previous.data
    val since = shortDateOf(previous.date)
    val duration = compactDuration(night.trackedSleepTime)
    val score = formatDecimal(night.score)
    return SleepComparison(
        title = title,
        stageDeltas = deltas,
        previousLabel = label,
        previousHeartRate = night.restingHeartRateBpm?.let { "$label: ${plainNumber(it)} bpm" },
        previousAwakenings = night.awakenings?.let { "$label: $it" },
        sentence = "Comparando com $since ($duration, nota $score).",
    )
}
