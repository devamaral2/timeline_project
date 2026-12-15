package app.braid.mobile.ui.threads

import kotlin.math.abs
import kotlin.math.min

/*
 * O trilho do gesto com paradas (spec "Deslizar com paradas"): quanto a linha anda para um dedo que andou [delta] e em que parada
 * ela está. É a `swipeTrack` do web (`components/threads/SwipeRow.tsx`) em Kotlin, sem Compose, para a JVM testar. As medidas
 * são em dp; [unit] é quantos pixels vale 1 dp (a densidade da tela) e vale 1 nos testes.
 */

/** A primeira parada do trilho: soltar nela vale a ação do lado. */
internal const val SWIPE_STOP_DP = 84f

/** A segunda parada, só onde há uma segunda ação à direita (o Cancelar das tarefas). */
internal const val SWIPE_SECOND_STOP_DP = 176f

/** O ímã: a menos disto de uma parada, a linha encaixa nela. */
internal const val SWIPE_MAGNET_DP = 16f

/** Além da última parada a linha ainda anda isto de ponta a ponta; depois, só uma fração do que o dedo andar. */
internal const val SWIPE_SLACK_DP = 14f
internal const val SWIPE_OVERSHOOT = 0.28f

/** Do lado sem ação a linha só cede um pouco, para dizer que ali não há nada. */
internal const val SWIPE_DEAD_SIDE_RATIO = 0.22f
internal const val SWIPE_DEAD_SIDE_MAX_DP = 28f

/** O resultado do trilho: onde a linha está desenhada (com sinal) e em que parada: 0 (nenhuma), 1 ou 2. */
internal data class SwipeTrack(
    val offset: Float,
    val stage: Int,
)

/**
 * A linha acompanha o dedo de ponta a ponta, encaixa na parada quando chega perto (o ímã) e, depois da última, anda só uma
 * fração. [stops] é quantas paradas o lado tem (0, 1 ou 2); do lado sem parada ela cede um pouco e mais nada. A parada vem da
 * distância já encaixada: a menos de 16 dp da primeira, a linha já está nela. [delta] é o que o dedo andou desde que o gesto
 * decidiu o eixo, sempre o valor cru, nunca o deslocamento desenhado.
 */
internal fun swipeTrack(
    delta: Float,
    stops: Int,
    unit: Float = 1f,
): SwipeTrack {
    val sign = if (delta < 0f) -1f else 1f
    val distance = abs(delta)
    if (stops <= 0) return SwipeTrack(sign * min(SWIPE_DEAD_SIDE_MAX_DP * unit, distance * SWIPE_DEAD_SIDE_RATIO), 0)
    val first = SWIPE_STOP_DP * unit
    val second = SWIPE_SECOND_STOP_DP * unit
    val marks = if (stops >= 2) floatArrayOf(first, second) else floatArrayOf(first)
    var shown = distance
    for (mark in marks) if (abs(shown - mark) < SWIPE_MAGNET_DP * unit) shown = mark
    val soft = marks.last() + SWIPE_SLACK_DP * unit
    if (shown > soft) shown = soft + (shown - soft) * SWIPE_OVERSHOOT
    val stage =
        when {
            stops >= 2 && shown >= second -> 2
            shown >= first -> 1
            else -> 0
        }
    return SwipeTrack(sign * shown, stage)
}

/** A distância (com sinal) em que a linha assenta quando a parada [stage] é confirmada. */
internal fun swipeStopOffset(
    stage: Int,
    unit: Float = 1f,
): Float = (if (stage >= 2) SWIPE_SECOND_STOP_DP else SWIPE_STOP_DP) * unit

/**
 * Em que parada a soltura vale. Soltar vale a parada em que a linha está, e antes da primeira ela volta. A parada armada
 * vence: o arremesso ([flung], na direção do lado) só conta com a linha antes de qualquer parada, e então vale a primeira, nunca a
 * segunda (Cancelar só parando nela). [reachedFling] diz que o dedo já andou o mínimo para o arremesso contar.
 */
internal fun swipeRelease(
    stage: Int,
    stops: Int,
    flung: Boolean,
    reachedFling: Boolean,
): Int {
    if (stops <= 0) return 0
    if (stage == 0 && flung && reachedFling) return 1
    return min(stage, stops)
}
