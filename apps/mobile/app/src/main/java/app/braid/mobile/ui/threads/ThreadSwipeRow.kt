package app.braid.mobile.ui.threads

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.domain.thread.ThreadSituation
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * O gesto sobre a linha da lista de threads (spec das threads minimalistas, tela "Gestos na lista"): arrastar para a direita
 * finaliza, para a esquerda reserva (e, em Finalizadas e Reservadas, devolve a Aguardando revisão). Enquanto a linha corre, o
 * símbolo da ação cresce atrás dela, do lado de onde ela sai; ao passar do limite ele dá um pulo, sai junto com a linha, a linha
 * fecha a altura e só então a thread muda de grupo. Abaixo do limite a linha volta ao lugar. Os tempos são os de `Motion`.
 */

/** O que o gesto faz: o nome (para o leitor de tela), o desenho e a cor do símbolo que cresce atrás da linha. */
internal class SwipeVisual(
    val label: String,
    val parts: List<SvgPart>,
    val color: Color,
)

/** O símbolo da ação que leva a thread a [target]: Finalizar (caixa de arquivo), Reservar (marcador) ou voltar à revisão (olho). */
@Composable
internal fun swipeVisual(target: ThreadSituation): SwipeVisual {
    val tokens = braidTokens()
    return when (target) {
        ThreadSituation.Finished -> SwipeVisual("Finalizar", BraidIcons.archive, tokens.success)
        ThreadSituation.Reserved -> SwipeVisual("Reservar", BraidIcons.bookmark, tokens.brandAccent)
        else -> SwipeVisual("Voltar para Aguardando revisão", BraidIcons.eye, MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A faixa onde o símbolo mora, atrás do começo da linha. */
private val SymbolSlot = 64.dp

/** O símbolo mede isto (o da tela "Gestos": 22). */
private val SymbolSize = 24.dp

/** Passou desta fração da largura, soltar confirma; antes disso a linha volta. */
private const val COMMIT_FRACTION = 0.35f

/** Um arremesso mais rápido que isto (px/s) confirma, desde que a linha já tenha andado um pouco. */
private const val FLING_VELOCITY = 1800f
private val FlingMinimum = 24.dp

private const val SYMBOL_REST_SCALE = 0.4f
private const val SYMBOL_POP_SCALE = 1.25f

/**
 * A linha que desliza. [right] é a ação de arrastar para a direita (o símbolo fica na ponta de começo) e [left] a de arrastar
 * para a esquerda; uma ausente trava aquele lado. [arriving] diz que a linha acaba de chegar de outro grupo (ou voltou de uma
 * recusa do servidor): ela abre a altura em vez de aparecer de uma vez. [onCommit] só é chamado com a linha já fora da tela e
 * fechada, e é aí que a thread muda de grupo.
 */
@Composable
internal fun SwipeableRow(
    right: SwipeVisual?,
    left: SwipeVisual?,
    arriving: Boolean,
    onCommit: (SwipeDirection) -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val slot = with(density) { SymbolSlot.toPx() }
    val flingMinimum = with(density) { FlingMinimum.toPx() }
    var width by remember { mutableFloatStateOf(0f) }
    val offset = remember { Animatable(0f) }
    val open = remember { Animatable(if (arriving) 0f else 1f) }
    var leaving by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (arriving) open.animateTo(1f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
    }
    val threshold = width * COMMIT_FRACTION

    fun leave(direction: SwipeDirection) {
        leaving = true
        scope.launch {
            val sign = if (direction == SwipeDirection.Right) 1f else -1f
            offset.animateTo(sign * (width + slot), tween(Motion.SWIPE_FLY_MS, easing = FastOutLinearInEasing))
            open.animateTo(0f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
            onCommit(direction)
        }
    }

    val dragState =
        rememberDraggableState { delta ->
            val lower = if (left != null) -width else 0f
            val upper = if (right != null) width else 0f
            scope.launch { offset.snapTo((offset.value + delta).coerceIn(lower, upper)) }
        }
    val shown = if (offset.value >= 0f) right else left
    val progress = if (threshold > 0f) (abs(offset.value) / threshold).coerceIn(0f, 1f) else 0f
    val armed = progress >= 1f
    val pop by animateFloatAsState(
        targetValue = if (armed) SYMBOL_POP_SCALE else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Motion.stiffness(Spring.StiffnessMedium)),
        label = "swipe-pop",
    )

    Box(
        modifier
            .onSizeChanged { width = it.width.toFloat() }
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                val height = (placeable.height * open.value).roundToInt()
                layout(placeable.width, height) { placeable.placeRelative(0, 0) }
            }.clipToBounds()
            .graphicsLayer { alpha = open.value }
            .semantics {
                customActions =
                    listOfNotNull(
                        right?.let {
                            CustomAccessibilityAction(it.label) {
                                onCommit(SwipeDirection.Right)
                                true
                            }
                        },
                        left?.let {
                            CustomAccessibilityAction(it.label) {
                                onCommit(SwipeDirection.Left)
                                true
                            }
                        },
                    )
            },
    ) {
        if (shown != null && offset.value != 0f) {
            val toRight = offset.value > 0f
            Box(
                Modifier
                    .fillMaxHeight()
                    .width(SymbolSlot)
                    .align(if (toRight) Alignment.CenterStart else Alignment.CenterEnd)
                    .graphicsLayer {
                        // Parado na ponta enquanto a linha o descobre; passada a faixa, vai junto com a borda da linha.
                        val ride = (abs(offset.value) - slot).coerceAtLeast(0f)
                        translationX = if (toRight) ride else -ride
                    }.clearAndSetSemantics {},
                contentAlignment = Alignment.Center,
            ) {
                SvgIcon(
                    parts = shown.parts,
                    size = SymbolSize,
                    color = shown.color,
                    strokeWidth = 1.75f,
                    modifier =
                        Modifier.graphicsLayer {
                            val scale = (SYMBOL_REST_SCALE + (1f - SYMBOL_REST_SCALE) * progress) * pop
                            scaleX = scale
                            scaleY = scale
                            alpha = progress.coerceAtLeast(0.15f)
                        },
                )
            }
        }
        Box(
            Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .background(MaterialTheme.colorScheme.background)
                .draggable(
                    orientation = Orientation.Horizontal,
                    state = dragState,
                    enabled = !leaving,
                    onDragStopped = { velocity ->
                        val travelled = offset.value
                        val direction = if (travelled > 0f) SwipeDirection.Right else SwipeDirection.Left
                        val allowed = if (direction == SwipeDirection.Right) right != null else left != null
                        val flung = abs(velocity) > FLING_VELOCITY && (velocity > 0f) == (travelled > 0f) && abs(travelled) > flingMinimum
                        if (allowed && travelled != 0f && (abs(travelled) >= threshold || flung)) {
                            leave(direction)
                        } else {
                            offset.animateTo(0f, spring(dampingRatio = 0.8f, stiffness = Motion.stiffness(Spring.StiffnessMedium)))
                        }
                    },
                ),
        ) {
            content()
        }
    }
}
