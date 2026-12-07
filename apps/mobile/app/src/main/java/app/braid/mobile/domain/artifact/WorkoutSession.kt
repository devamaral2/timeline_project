package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.time.MONTHS_LONG
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.domain.timeline.weekday
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale
import kotlin.math.floor

/*
 * O que a tela de um treino do relógio mostra (ADR 0035): porta, linha a linha, de `lib/artifacts/workout-session.ts`
 * do web, conferida contra as fixtures `workout-session` geradas por ele. Só entra o que o relógio informou; seção sem
 * dado não existe.
 */

data class WorkoutFigure(
    val label: String,
    val value: String,
    val unit: String? = null,
)

data class WorkoutStat(
    val value: String,
    val label: String,
)

data class WorkoutSignal(
    val name: String,
    val value: String,
    val aside: String? = null,
)

data class WorkoutZone(
    val zone: Int,
    /** "< Z1" (abaixo da zona 1) ou de "Z1" a "Z5", como o relógio conta; `zone` (1 a 6) escolhe a cor. */
    val label: String,
    val time: String?,
    val percent: String?,
    val seconds: Double,
)

data class WorkoutSplitRow(
    val label: String,
    val pace: String,
    /** A barra do trecho, de 0 a 100: o mais rápido enche. */
    val speed: Int,
    /** O trecho que não fecha 1 km. */
    val partial: Boolean,
    val heartRate: String?,
    val calories: String?,
    val cadence: String?,
)

data class WorkoutFormRow(
    val name: String,
    val value: String,
    val min: String,
    val max: String,
    /** Onde a média cai entre o mínimo e o máximo, de 0 a 100. */
    val position: Int,
)

/** Um ponto do desenho do trajeto, nas unidades de [WORKOUT_ROUTE_WIDTH] por [WORKOUT_ROUTE_HEIGHT]. */
data class WorkoutRoutePoint(
    val x: Double,
    val y: Double,
)

data class WorkoutRoute(
    val path: String,
    val start: WorkoutRoutePoint,
    val end: WorkoutRoutePoint,
)

data class WorkoutEffectRow(
    val name: String,
    val value: String,
    val amount: Double,
)

data class WorkoutEffect(
    val rows: List<WorkoutEffectRow>,
    val load: String?,
)

data class WorkoutView(
    val title: String,
    val headline: WorkoutFigure,
    val side: WorkoutFigure?,
    val stats: List<WorkoutStat>,
    val route: WorkoutRoute?,
    val splits: List<WorkoutSplitRow>,
    val form: List<WorkoutFormRow>,
    val zones: List<WorkoutZone>,
    val signals: List<WorkoutSignal>,
    val effect: WorkoutEffect?,
)

const val WORKOUT_ROUTE_WIDTH = 356.0
const val WORKOUT_ROUTE_HEIGHT = 170.0
private const val ROUTE_PADDING = 18.0

private const val SECONDS_PER_HOUR = 3600L
private const val SECONDS_PER_MINUTE = 60L
private const val METERS_PER_KILOMETRE = 1000.0
private const val MILLIS_PER_SECOND = 1000.0
private const val PERCENT = 100.0
private const val MIDDLE = 50
private const val FULL_SPLIT_MIN = 995.0
private const val FULL_SPLIT_MAX = 1005.0
private const val HALF_TURN_DEGREES = 180.0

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

private fun oneDecimal(value: Double): String = fixedDecimals(value, 1)

private fun twoDecimals(value: Double): String = fixedDecimals(value, 2)

private fun whole(value: Double): String = formatDecimal(roundHalfUp(value))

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

private fun titleOf(data: WorkoutSessionData): String {
    val start = data.startedAt
    val finish = data.finishedAt ?: start.plusMillis((data.durationSeconds * MILLIS_PER_SECOND).toLong())
    val key = dayKeyOf(start)
    val (_, month, day) = key.split("-").map(String::toInt)
    val weekday = weekday(key).replace("-feira", "")
    return "$weekday, $day de ${MONTHS_LONG[month - 1]} · ${formatTime(start)} → ${formatTime(finish)}"
}

private fun splitRows(splits: List<WorkoutSplit>): List<WorkoutSplitRow> {
    val paces = splits.map { it.durationSeconds / (it.distanceMeters / METERS_PER_KILOMETRE) }
    val fastest = paces.min()
    var kilometre = 0
    return splits.mapIndexed { index, split ->
        val full = split.distanceMeters >= FULL_SPLIT_MIN && split.distanceMeters <= FULL_SPLIT_MAX
        if (full) kilometre += 1
        WorkoutSplitRow(
            label = if (full) "km $kilometre" else "${workoutKilometres(split.distanceMeters)} km",
            pace = workoutClock(paces[index]),
            speed = roundHalfUp(PERCENT * fastest / paces[index]).toInt(),
            partial = !full,
            heartRate = split.heartRateBpm?.let(::whole),
            calories = split.calories?.let(::whole),
            cadence = split.cadenceSpm?.let(::whole),
        )
    }
}

private fun formRow(
    name: String,
    range: WorkoutRange?,
    unit: String,
    format: (Double) -> String,
): WorkoutFormRow? {
    if (range == null) return null
    val span = range.max - range.min
    val position = if (span > 0) roundHalfUp(PERCENT * (range.average - range.min) / span).toInt() else MIDDLE
    return WorkoutFormRow(
        name = name,
        value = "${format(range.average)} $unit",
        min = format(range.min),
        max = format(range.max),
        position = position.coerceIn(0, PERCENT.toInt()),
    )
}

/** O trajeto do GPS desenhado na caixa, sem mapa: leste para a direita, norte para cima, sem esticar. */
fun workoutRouteOf(points: List<Pair<Double, Double>>?): WorkoutRoute? {
    if (points == null || points.size < 2) return null
    val meanLatitude = points.sumOf { it.first } / points.size
    // `StrictMath` é o fdlibm, o mesmo cosseno do V8.
    val shrink = StrictMath.cos(meanLatitude * Math.PI / HALF_TURN_DEGREES)
    val flat = points.map { (latitude, longitude) -> longitude * shrink to -latitude }
    val minX = flat.minOf { it.first }
    val minY = flat.minOf { it.second }
    val spanX = flat.maxOf { it.first } - minX
    val spanY = flat.maxOf { it.second } - minY
    if (spanX == 0.0 && spanY == 0.0) return null
    val scale =
        minOf(
            (WORKOUT_ROUTE_WIDTH - 2 * ROUTE_PADDING) / (if (spanX == 0.0) Double.MIN_VALUE else spanX),
            (WORKOUT_ROUTE_HEIGHT - 2 * ROUTE_PADDING) / (if (spanY == 0.0) Double.MIN_VALUE else spanY),
        )
    val offsetX = (WORKOUT_ROUTE_WIDTH - spanX * scale) / 2
    val offsetY = (WORKOUT_ROUTE_HEIGHT - spanY * scale) / 2

    fun round(value: Double) = roundHalfUp(value * 10) / 10
    val drawn = flat.map { (x, y) -> WorkoutRoutePoint(round(offsetX + (x - minX) * scale), round(offsetY + (y - minY) * scale)) }
    return WorkoutRoute(
        path = "M" + drawn.joinToString("L") { "${plainNumber(it.x)} ${plainNumber(it.y)}" },
        start = drawn.first(),
        end = drawn.last(),
    )
}

private fun zonesOf(seconds: List<Double>?): List<WorkoutZone> {
    if (seconds == null) return emptyList()
    val total = seconds.sum()
    if (total <= 0) return emptyList()
    return seconds.mapIndexed { index, value ->
        WorkoutZone(
            zone = index + 1,
            label = if (index == 0) "< Z1" else "Z$index",
            seconds = value,
            time = if (value > 0) workoutClock(value) else null,
            percent = if (value > 0) "${oneDecimal(PERCENT * value / total)}%" else null,
        )
    }
}

private fun effectOf(data: WorkoutSessionData): WorkoutEffect? {
    val rows =
        listOf("Aeróbico" to data.aerobicTrainingEffect, "Anaeróbico" to data.anaerobicTrainingEffect)
            .mapNotNull { (name, amount) -> amount?.let { WorkoutEffectRow(name, oneDecimal(it), it) } }
    val load = data.trainingLoad?.let(::whole)
    return if (rows.isEmpty() && load == null) null else WorkoutEffect(rows, load)
}

/**
 * A tela de um treino de um dos [WORKOUT_SESSION_ARTIFACT_TYPES]. O treino livre ignora os campos de deslocamento, e só
 * a caminhada ou corrida desenha o trajeto.
 */
fun workoutViewOf(
    type: ArtifactType,
    data: WorkoutSessionData,
): WorkoutView {
    val moving = data.takeIf { type != ArtifactType.FreeTraining }
    val distance = moving?.distanceMeters?.takeIf { it > 0 }
    val pace = workoutPaceSeconds(distance, data.durationSeconds)
    val clock = workoutClock(data.durationSeconds)
    val calories = data.calories?.let(::whole)

    val headline =
        if (distance != null) {
            WorkoutFigure("Distância", workoutKilometres(distance), "km")
        } else {
            WorkoutFigure("Duração", clock)
        }
    val side =
        when {
            distance != null -> WorkoutFigure("Duração", clock)
            calories != null -> WorkoutFigure("Calorias", "$calories kcal")
            else -> null
        }

    fun heart(
        value: Double?,
        label: String,
    ): WorkoutStat? = value?.let { WorkoutStat(whole(it), label) }
    val stats =
        if (distance != null) {
            listOfNotNull(
                pace?.let { WorkoutStat(workoutClock(it.toDouble()), "ritmo médio /km") },
                heart(data.avgHeartRateBpm, "FC média, bpm"),
                calories?.let { WorkoutStat(it, "kcal") },
            )
        } else {
            listOfNotNull(
                heart(data.avgHeartRateBpm, "FC média, bpm"),
                heart(data.maxHeartRateBpm, "FC máxima"),
                heart(data.minHeartRateBpm, "FC mínima"),
            )
        }

    return WorkoutView(
        title = titleOf(data),
        headline = headline,
        side = side,
        stats = stats,
        route = if (type == ArtifactType.WalkingRunning) workoutRouteOf(data.route) else null,
        splits =
            moving
                ?.splits
                ?.takeIf { it.isNotEmpty() }
                ?.let(::splitRows)
                .orEmpty(),
        form =
            listOfNotNull(
                formRow("Contato com o solo", moving?.groundContactMs, "ms", ::whole),
                formRow("Oscilação vertical", moving?.verticalOscillationCm, "cm", ::oneDecimal),
                formRow("Razão vertical", moving?.verticalRatioPercent, "%", ::oneDecimal),
            ),
        zones = zonesOf(data.hrZoneSeconds),
        signals = signalsOf(data, moving, hasDistance = distance != null),
        effect = effectOf(data),
    )
}

/** Sem distância, a FC máxima já está nos três números do topo e não se repete aqui. */
private fun signalsOf(
    data: WorkoutSessionData,
    moving: WorkoutSessionData?,
    hasDistance: Boolean,
): List<WorkoutSignal> =
    listOfNotNull(
        if (hasDistance) {
            signalOf("FC máxima", data.maxHeartRateBpm, "FC mínima", "mín", data.minHeartRateBpm, ::whole, "bpm")
        } else {
            null
        },
        signalOf("Velocidade média", moving?.avgSpeedKmh, "Velocidade máxima", "máx", moving?.maxSpeedKmh, ::twoDecimals, "km/h"),
        signalOf("Cadência", moving?.cadenceSpm, "Cadência máxima", "máx", moving?.maxCadenceSpm, ::whole, "passos/min"),
        moving?.steps?.let { WorkoutSignal("Passos", whole(it)) },
        moving?.strideLengthMeters?.let { WorkoutSignal("Passada média", "${twoDecimals(it)} m") },
    )

/** Com a medida principal, o extremo vai ao lado dela; sem ela, o extremo aparece sozinho. */
private fun <T : Number> signalOf(
    name: String,
    main: T?,
    aloneName: String,
    prefix: String,
    extreme: T?,
    format: (T) -> String,
    unit: String,
): WorkoutSignal? =
    when {
        main != null -> WorkoutSignal(name, "${format(main)} $unit", extreme?.let { "$prefix ${format(it)}" })
        extreme != null -> WorkoutSignal(aloneName, "${format(extreme)} $unit")
        else -> null
    }
