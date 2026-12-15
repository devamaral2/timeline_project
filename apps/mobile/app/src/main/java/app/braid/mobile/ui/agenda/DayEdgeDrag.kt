package app.braid.mobile.ui.agenda

import androidx.compose.animation.core.TweenSpec
import androidx.compose.animation.core.tween
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.stopScroll
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.ui.tasks.PAGE_EDGE_DP
import app.braid.mobile.ui.tasks.PageDragStep
import app.braid.mobile.ui.tasks.PageDragZone
import app.braid.mobile.ui.tasks.pageDragStep
import app.braid.mobile.ui.tasks.pageDragZone
import app.braid.mobile.ui.tasks.settleMs
import app.braid.mobile.ui.tasks.settleTarget
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** A posição fracionária do carrossel em páginas (dias): a página atual mais a fração em que o dedo a deslocou. */
internal fun dayPosition(
    currentPage: Int,
    offsetFraction: Float,
): Float = currentPage + offsetFraction

/**
 * O dia onde o carrossel assenta ao soltar um arrasto de borda: as mesmas regras do seletor de status ([settleTarget]) sobre a
 * posição fracionária. [velocity] é a do dedo em dp por milissegundo, com sinal.
 */
internal fun daySettleTarget(
    currentPage: Int,
    offsetFraction: Float,
    velocity: Float,
    pageCount: Int,
): Int = settleTarget(dayPosition(currentPage, offsetFraction), velocity, pageCount)

/**
 * A borda da tela troca de dia mesmo por cima de uma linha, como no seletor de status: um arrasto que começa a menos de
 * [PAGE_EDGE_DP] de um lado ([pageDragZone] é [PageDragZone.Page]) é tomado na passada Initial, antes da linha com gesto (que só olha
 * a passada Main) e do próprio carrossel, e anda o [pager] direto. O resto da tela não passa por aqui: o vazio do dia já é do
 * carrossel, e o meio da linha fica com a linha. Mais vertical que horizontal larga a rolagem inteira ([pageDragStep]).
 */
internal fun Modifier.dayEdgeDrag(pager: PagerState): Modifier =
    composed {
        val scope = rememberCoroutineScope()
        pointerInput(pager) {
            val slop = viewConfiguration.touchSlop
            val edgePx = PAGE_EDGE_DP.dp.toPx()
            val dpPerPx = 1f / density
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                // Sem faixa de cabeçalho aqui: só as bordas contam.
                val zone = pageDragZone(down.position.x, down.position.y, size.width.toFloat(), 0f, edgePx)
                val tracker = VelocityTracker()
                tracker.addPointerInputChange(down)
                var dragX = 0f
                var dragY = 0f
                var applied = 0f
                var dragging = false
                while (zone == PageDragZone.Page) {
                    val pointers = awaitPointerEvent(PointerEventPass.Initial)
                    val change = pointers.changes.firstOrNull { it.id == down.id }
                    if (change == null) {
                        if (dragging) release(scope, pager, 0f)
                        break
                    }
                    tracker.addPointerInputChange(change)
                    if (change.changedToUpIgnoreConsumed()) {
                        if (dragging) {
                            change.consume()
                            // Pixels por segundo do dedo viram dp por milissegundo.
                            release(scope, pager, tracker.calculateVelocity().x * dpPerPx / 1000f)
                        }
                        break
                    }
                    val delta = change.positionChange()
                    dragX += delta.x
                    dragY += delta.y
                    if (!dragging) {
                        when (pageDragStep(dragX, dragY, slop, consumed = change.isConsumed)) {
                            PageDragStep.Yield -> break
                            PageDragStep.Take -> {
                                dragging = true
                                scope.launch { pager.stopScroll(MutatePriority.UserInput) }
                            }
                            PageDragStep.Wait -> Unit
                        }
                    }
                    if (dragging) {
                        // Dedo para a esquerda (dx negativo) avança o dia.
                        pager.dispatchRawDelta(-(dragX - applied))
                        applied = dragX
                        change.consume()
                    }
                }
            }
        }
    }

private fun release(
    scope: CoroutineScope,
    pager: PagerState,
    velocity: Float,
) {
    val target = daySettleTarget(pager.currentPage, pager.currentPageOffsetFraction, velocity, pager.pageCount)
    scope.launch {
        pager.animateScrollToPage(
            target,
            animationSpec = daySettleSpec(dayPosition(pager.currentPage, pager.currentPageOffsetFraction), target),
        )
    }
}

/**
 * A animação que assenta o carrossel no dia [to] saindo da posição [from] (em páginas): os mesmos tempos `Motion.PAGE_SETTLE*` do
 * seletor de status, já na escala, em vez da mola padrão do Compose, que andaria no tempo cheio.
 */
internal fun daySettleSpec(
    from: Float,
    to: Int,
): TweenSpec<Float> =
    tween(
        settleMs(from, to, Motion.PAGE_SETTLE_MS, Motion.PAGE_SETTLE_STEP_MS, Motion.PAGE_SETTLE_MAX_MS),
        easing = { fraction -> 1f - (1f - fraction).let { it * it * it * it } },
    )
