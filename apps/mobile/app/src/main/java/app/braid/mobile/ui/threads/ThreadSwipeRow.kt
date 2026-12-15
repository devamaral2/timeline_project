package app.braid.mobile.ui.threads

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.ui.chat.rememberReducedMotion
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * O gesto sobre a linha das listas (threads, tarefas e Agenda), um componente só (spec "Deslizar com paradas"): a linha corre
 * num trilho com paradas (`swipeTrack`, em `SwipeTrack.kt`), a primeira a 84 dp e, onde há uma segunda ação à direita, a segunda a
 * 176 dp. Atrás da linha, do lado de onde ela sai, cada parada é uma coluna com o glifo e o nome da ação; a que a linha alcança
 * fica armada, na cor da ação. Soltar vale a parada em que a linha está; antes da primeira ela volta ao lugar.
 *
 * A confirmação tem quatro tempos: o glifo da parada pula; a linha fecha de volta ao lugar, como gaveta, já no estado novo;
 * descansa um instante; fecha a altura e sai. A ação que "fica" (o Feito da Agenda) para no segundo tempo. Quem usa ouve três
 * momentos: [onCommit] ao soltar (a tela grava), [onChange] quando a linha passa a mostrar o estado novo e [onLeave] quando ela
 * terminou. Os tempos são os de `Motion`; com movimento reduzido (e nas ações do leitor de tela) os três acontecem ao soltar.
 */

/** O que o gesto faz: o nome (para o leitor de tela e a coluna), o desenho, o traço e a cor do glifo atrás da linha. */
internal class SwipeVisual(
    val label: String,
    val parts: List<SvgPart>,
    val color: Color,
    val strokeWidth: Float = 1.75f,
)

/**
 * Uma parada do trilho: a [action] que a tela grava, o desenho dela e se a linha fica onde está depois ([stays], o Feito da
 * Agenda, onde a tarefa continua no dia com o glifo novo).
 */
internal class SwipeStop<A>(
    val action: A,
    val visual: SwipeVisual,
    val stays: Boolean = false,
)

/** O símbolo da ação que leva a thread a [target]: Finalizar (caixa de arquivo), Reservar (marcador) ou voltar à revisão (círculo com ponto). */
@Composable
internal fun swipeVisual(target: ThreadSituation): SwipeVisual {
    val tokens = braidTokens()
    return when (target) {
        ThreadSituation.Finished -> SwipeVisual("Finalizar", BraidIcons.archive, tokens.success)
        ThreadSituation.Reserved -> SwipeVisual("Reservar", BraidIcons.bookmark, tokens.warning)
        else -> SwipeVisual("Aguardando revisão", BraidIcons.openMark, MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * A conta do gesto confirmado: qual ação ele levou e se a linha já avisou que mostra o estado novo ([change]) e que terminou
 * ([leave]). Cada aviso sai uma vez só; [flush] cumpre os que faltam quando a linha sai da composição antes do fim.
 */
internal class UnfinishedSwipe<A> {
    private var action: A? = null
    private var changed = false

    fun begin(value: A) {
        action = value
        changed = false
    }

    fun change(callback: (A) -> Unit) {
        val value = action ?: return
        if (changed) return
        changed = true
        callback(value)
    }

    fun leave(callback: (A) -> Unit) {
        val value = action ?: return
        action = null
        callback(value)
    }

    fun flush(
        onChange: (A) -> Unit,
        onLeave: (A) -> Unit,
    ) {
        change(onChange)
        leave(onLeave)
    }
}

/** As fases do gesto, como as do `SwipeRow` do web. */
private enum class Phase { Idle, Drag, Release, Confirm, Close, Rest, Collapse }

/** O fechar de gaveta passa um pouco do ponto antes de assentar (`cubic-bezier(.3, 1.2, .4, 1)`). */
private val ReleaseEasing = CubicBezierEasing(0.3f, 1.2f, 0.4f, 1f)

/** Um arremesso mais rápido que isto (px/s) vale a primeira parada, desde que a linha já tenha andado um pouco. */
private const val FLING_VELOCITY = 1800f
private val FlingMinimum = 24.dp

private val StopWidth = 84.dp
private val SecondStopWidth = 92.dp
private val GlyphSize = 22.dp
private val HandleWidth = 3.dp
private val HandleHeight = 22.dp

/** O fio que separa a parada da seguinte: 16 dp e, armado, 26. */
private val RuleRest = 16.dp
private val RuleArmed = 26.dp
private const val POP_SCALE = 1.3f

/**
 * A linha que desliza. [right] são as paradas da direita (a primeira e, se houver, a segunda) e [left] as da esquerda; um lado
 * vazio só cede um pouco. As paradas são as da linha antes do gesto: a tela as calcula do cartão como ele estava (a linha de
 * saída fica guardada assim) e o componente as congela ao soltar. [content] recebe a ação confirmada enquanto a linha mostra o
 * estado novo e ainda não saiu (do fechar de gaveta ao fim), e `null` fora disso: é com ela que o título da tarefa feita ou
 * cancelada ganha o risco.
 */
@Composable
internal fun <A> SwipeableRow(
    right: List<SwipeStop<A>>,
    left: List<SwipeStop<A>>,
    onCommit: (A) -> Unit,
    modifier: Modifier = Modifier,
    onChange: (A) -> Unit = {},
    onLeave: (A) -> Unit = {},
    content: @Composable (leaving: A?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val haptics = LocalHapticFeedback.current
    val reduced = rememberReducedMotion()
    val unit = density.density
    val flingMinimum = with(density) { FlingMinimum.toPx() }
    val currentRight by rememberUpdatedState(right)
    val currentLeft by rememberUpdatedState(left)
    val currentCommit by rememberUpdatedState(onCommit)
    val currentChange by rememberUpdatedState(onChange)
    val currentLeave by rememberUpdatedState(onLeave)

    var phase by remember { mutableStateOf(Phase.Idle) }
    val offset = remember { Animatable(0f) }
    val collapse = remember { Animatable(1f) }
    val pop = remember { Animatable(1f) }
    var sideRight by remember { mutableStateOf(true) }
    var stage by remember { mutableIntStateOf(0) }

    /** O dedo, em pixels, desde que o gesto começou: o valor cru do qual o trilho tira a linha desenhada. */
    var raw by remember { mutableFloatStateOf(0f) }
    var chosen by remember { mutableStateOf<SwipeStop<A>?>(null) }
    var frozen by remember { mutableStateOf<List<SwipeStop<A>>?>(null) }

    /** O gesto confirmado que ainda não terminou: o que a linha deve à tela se sair da composição antes do fim. */
    val unfinished = remember { UnfinishedSwipe<A>() }

    val enabled = right.isNotEmpty() || left.isNotEmpty()
    val busy = phase == Phase.Confirm || phase == Phase.Close || phase == Phase.Rest || phase == Phase.Collapse

    fun stopsOf(toRight: Boolean): List<SwipeStop<A>> = if (toRight) currentRight else currentLeft

    suspend fun settle() {
        phase = Phase.Idle
        stage = 0
        chosen = null
        frozen = null
        collapse.snapTo(1f)
    }

    /** Ao soltar numa parada: a tela grava, e a linha segue os quatro tempos (ou tudo de uma vez, com movimento reduzido). */
    fun commit(
        toRight: Boolean,
        at: Int,
        stop: SwipeStop<A>,
    ) {
        sideRight = toRight
        stage = at
        chosen = stop
        frozen = stopsOf(toRight)
        unfinished.begin(stop.action)
        currentCommit(stop.action)
        scope.launch {
            if (reduced) {
                offset.snapTo(0f)
                unfinished.change(currentChange)
                unfinished.leave(currentLeave)
                settle()
                return@launch
            }
            // A linha assenta na parada e o glifo dela pula; depois fecha de volta, já no estado novo.
            phase = Phase.Confirm
            launch {
                pop.snapTo(1f)
                pop.animateTo(POP_SCALE, tween(Motion.SWIPE_POP_MS / 2, easing = FastOutSlowInEasing))
                pop.animateTo(1f, tween(Motion.SWIPE_POP_MS / 2, easing = FastOutSlowInEasing))
            }
            offset.animateTo(
                (if (toRight) 1f else -1f) * swipeStopOffset(at, unit),
                tween(Motion.SWIPE_SNAP_MS, easing = FastOutSlowInEasing),
            )
            delay(Motion.SWIPE_CONFIRM_MS.toLong())
            phase = Phase.Close
            unfinished.change(currentChange)
            offset.animateTo(0f, tween(Motion.SWIPE_RELEASE_MS, easing = ReleaseEasing))
            if (stop.stays) {
                unfinished.leave(currentLeave)
                settle()
                return@launch
            }
            phase = Phase.Rest
            delay(Motion.SWIPE_REST_MS.toLong())
            phase = Phase.Collapse
            collapse.animateTo(0f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
            // A tela tira a linha daqui; se ela ficar (a gravação falhou e a lista a devolveu), volta a ser uma linha comum.
            unfinished.leave(currentLeave)
            settle()
        }
    }

    // A linha que sai da composição no meio do gesto (troca de aba ou de modo, rolagem) perde a corrotina que fecharia a conta: o
    // que falta dos três momentos acontece aqui, uma vez, e a tela não fica com a linha de saída para sempre.
    DisposableEffect(Unit) {
        onDispose { unfinished.flush(currentChange, currentLeave) }
    }

    /** O leitor de tela escolhe a ação sem gesto: os três momentos acontecem de uma vez. */
    fun commitNow(stop: SwipeStop<A>) {
        currentCommit(stop.action)
        currentChange(stop.action)
        currentLeave(stop.action)
    }

    fun release() {
        stage = 0
        if (reduced) {
            scope.launch {
                offset.snapTo(0f)
                phase = Phase.Idle
            }
            return
        }
        phase = Phase.Release
        scope.launch {
            offset.animateTo(0f, tween(Motion.SWIPE_RELEASE_MS, easing = ReleaseEasing))
            if (phase == Phase.Release) phase = Phase.Idle
        }
    }

    val dragState =
        rememberDraggableState { delta ->
            raw += delta
            val toRight = raw >= 0f
            val track = swipeTrack(raw, stopsOf(toRight).size, unit)
            sideRight = toRight
            if (track.stage != stage && track.stage > 0) haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
            stage = track.stage
            scope.launch { offset.animateTo(track.offset, tween(Motion.SWIPE_SNAP_MS, easing = FastOutSlowInEasing)) }
        }

    val distance = abs(offset.value) / unit
    val firstProgress = (distance / (SWIPE_STOP_DP)).coerceIn(0f, 1f)
    val secondProgress = ((distance - SWIPE_STOP_DP) / (SWIPE_SECOND_STOP_DP - SWIPE_STOP_DP)).coerceIn(0f, 1f)
    val shownStops = frozen ?: stopsOf(sideRight)
    val leavingAction = chosen?.takeIf { !it.stays && (phase == Phase.Close || phase == Phase.Rest || phase == Phase.Collapse) }?.action

    Box(
        modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                val height = (placeable.height * collapse.value).roundToInt()
                layout(placeable.width, height) { placeable.placeRelative(0, 0) }
            }.clipToBounds()
            .semantics {
                customActions =
                    (right + left).map { stop ->
                        CustomAccessibilityAction(stop.visual.label) {
                            if (!busy) commitNow(stop)
                            true
                        }
                    }
            },
    ) {
        if (offset.value != 0f) {
            Stops(
                stops = shownStops,
                toRight = sideRight,
                stage = stage,
                firstProgress = firstProgress,
                secondProgress = secondProgress,
                popping = phase == Phase.Confirm,
                pop = pop.value,
                modifier = Modifier.align(if (sideRight) Alignment.CenterStart else Alignment.CenterEnd),
            )
        }
        Box(
            Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .background(MaterialTheme.colorScheme.background)
                .then(
                    if (enabled) {
                        Modifier.draggable(
                            orientation = Orientation.Horizontal,
                            state = dragState,
                            enabled = !busy,
                            onDragStarted = {
                                raw = 0f
                                stage = 0
                                phase = Phase.Drag
                            },
                            onDragStopped = { velocity ->
                                val toRight = raw >= 0f
                                val stops = stopsOf(toRight)
                                val flung = abs(velocity) > FLING_VELOCITY && (velocity > 0f) == toRight
                                val at = swipeRelease(swipeTrack(raw, stops.size, unit).stage, stops.size, flung, abs(raw) > flingMinimum)
                                val stop = if (at == 0) null else stops.getOrNull(at - 1)
                                if (stop != null) commit(toRight, at, stop) else release()
                            },
                        )
                    } else {
                        Modifier
                    },
                ),
        ) {
            content(leavingAction)
            if (phase == Phase.Drag || phase == Phase.Confirm) {
                // O puxador: uma barra um pouco fora da borda da linha que avança, nunca sobre o conteúdo.
                Box(
                    Modifier
                        .align(if (sideRight) Alignment.CenterStart else Alignment.CenterEnd)
                        .offset(x = if (sideRight) (-8).dp else 8.dp)
                        .size(HandleWidth, HandleHeight)
                        .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f), RoundedCornerShape(3.dp)),
                )
            }
        }
    }
}

/**
 * As paradas atrás da linha, do lado de onde ela sai: uma coluna por ação (84 dp a primeira, 92 a segunda) com o glifo e o nome
 * embaixo. A coluna começa apagada e ganha opacidade com o avanço; armada, toma a cor da ação e o fio que a separa cresce.
 */
@Composable
private fun <A> Stops(
    stops: List<SwipeStop<A>>,
    toRight: Boolean,
    stage: Int,
    firstProgress: Float,
    secondProgress: Float,
    popping: Boolean,
    pop: Float,
    modifier: Modifier = Modifier,
) {
    val ordered = if (toRight) stops else stops.asReversed()
    Row(modifier.fillMaxHeight().clearAndSetSemantics {}, horizontalArrangement = Arrangement.Start) {
        ordered.forEachIndexed { shownIndex, stop ->
            val index = if (toRight) shownIndex else stops.size - 1 - shownIndex
            val armed = stage == index + 1
            val color = if (armed) stop.visual.color else braidTokens().faint
            val alpha = if (index == 0) 0.25f + 0.75f * firstProgress else 0.3f + 0.7f * secondProgress
            val ruleHeight by animateDpAsState(if (armed) RuleArmed else RuleRest, tween(Motion.SWIPE_SNAP_MS), label = "swipe-rule")
            Box(Modifier.width(if (index == 0) StopWidth else SecondStopWidth).fillMaxHeight().graphicsLayer { this.alpha = alpha }) {
                Column(
                    Modifier.align(Alignment.Center).padding(horizontal = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    SvgIcon(
                        parts = stop.visual.parts,
                        size = GlyphSize,
                        color = color,
                        strokeWidth = stop.visual.strokeWidth,
                        modifier =
                            Modifier.graphicsLayer {
                                val scale = if (armed && popping) pop else 1f
                                scaleX = scale
                                scaleY = scale
                            },
                    )
                    Text(
                        stop.visual.label,
                        color = color,
                        fontSize = 12.sp,
                        lineHeight = 14.sp,
                        fontWeight = FontWeight.Medium,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                    )
                }
                // O fio que separa a parada da seguinte, do lado de dentro; cresce e toma a cor da ação quando a linha encaixa nela.
                Box(
                    Modifier
                        .align(if (toRight) Alignment.CenterEnd else Alignment.CenterStart)
                        // Um pouco para dentro da parada: o fio nunca encosta na linha que chega.
                        .offset(x = if (toRight) (-14).dp else 14.dp)
                        .width(1.dp)
                        .height(ruleHeight)
                        .background(if (armed) color else hairlineColor()),
                )
            }
        }
    }
}
