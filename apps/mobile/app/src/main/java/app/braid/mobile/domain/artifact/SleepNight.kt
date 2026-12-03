package app.braid.mobile.domain.artifact

import kotlin.math.floor

/** Os estágios da noite, na ordem fixa em que o detalhe os mostra. */
enum class SleepStage(
    val label: String,
) {
    Deep("Profundo"),
    Light("Leve"),
    Rem("REM"),
    Awake("Acordado"),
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

/** Um sinal da noite: o nome e o valor já escrito ("52 bpm"). */
data class SleepSignal(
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

fun sleepNightOf(data: SleepData): SleepNight {
    val informed =
        listOf(
            SleepStage.Deep to data.deepMinutes,
            SleepStage.Light to data.lightMinutes,
            SleepStage.Rem to data.remMinutes,
            SleepStage.Awake to data.awakeMinutes,
        ).mapNotNull { (stage, minutes) -> minutes?.let { stage to it } }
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
            data.bedtime?.let { SleepSignal("Deitou", it) },
            data.wakeTime?.let { SleepSignal("Acordou", it) },
            data.restingHeartRateBpm?.let { SleepSignal("FC de repouso", "${plainNumber(it)} bpm") },
            data.awakenings?.let { SleepSignal("Despertares", it.toString()) },
        )
    return SleepNight(stages, signals)
}

private const val PERCENT = 100.0
private const val HALF = 0.5

/** O número como o web o escreve: inteiro sem casas, decimal com ponto (o `${n}` do JavaScript). */
internal fun plainNumber(value: Double): String = if (value == floor(value)) value.toLong().toString() else value.toString()
