package app.braid.mobile.ui.threads

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.domain.thread.ThreadSituation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * O gesto sobre a linha das listas (threads, tarefas e Agenda): arrastar para a direita faz uma ação, para a esquerda outra
 * (um lado ausente trava). Enquanto a linha corre, o símbolo da ação cresce atrás dela, do lado de onde ela sai; ao passar do
 * limite ele dá um pulo, sai junto com a linha, a linha fecha a altura e só então o item muda de grupo. Abaixo do limite a
 * linha volta ao lugar. Os tempos são os de `Motion`.
 *
 * A tarefa acrescenta o "segurar e escolher" (ADR 0047): arrastar para a direita além do limite e parar com o dedo por
 * [HOLD_MS] abre a linha até [REVEAL_WIDTH], mostrando duas escolhas atrás dela; o toque numa escolhe, e tocar fora, tocar na
 * linha ou deslizar de volta fecha sem mudar nada. Uma escolha (ou a ação da direita) pode sair voando ([SwipeExit.Fly]) ou
 * deixar a linha voltar ao lugar ([SwipeExit.Return], o "Feito" da Agenda, onde a tarefa continua no dia).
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

/** Como a linha sai depois de uma ação: voando e fechando a altura (a thread, ou a tarefa que muda de aba), ou voltando ao lugar. */
internal enum class SwipeExit { Fly, Return }

/** Uma das escolhas que o "segurar" abre atrás da linha. */
internal class HoldChoice(
    val visual: SwipeVisual,
    val exit: SwipeExit = SwipeExit.Fly,
)

/**
 * Qual linha está aberta pelo "segurar", para as linhas de uma tela dividirem: só uma abre por vez, e um toque fora dela a
 * fecha (veja [dismissRevealOnOutsideTap]). Não guarda estado entre telas.
 */
@Stable
class SwipeReveal {
    /** A chave da linha aberta; `null` com todas fechadas. */
    var openKey by mutableStateOf<Any?>(null)
        private set

    /** Onde a linha aberta está na janela: o toque dentro dela não a fecha por fora, a linha decide. */
    var openBounds: Rect = Rect.Zero
        private set

    fun open(
        key: Any,
        bounds: Rect,
    ) {
        openKey = key
        openBounds = bounds
    }

    /**
     * A linha [key] se moveu na janela (a lista rolou com a escolha aberta): só a linha aberta atualiza o retângulo, para o
     * toque na escolha, que andou junto, não cair fora do retângulo velho e fechar a faixa antes da escolha.
     */
    fun track(
        key: Any,
        bounds: Rect,
    ) {
        if (openKey == key) openBounds = bounds
    }

    fun close() {
        openKey = null
    }
}

/** O estado de uma tela com linhas que abrem; lembrado enquanto a tela vive. */
@Composable
internal fun rememberSwipeReveal(): SwipeReveal = remember { SwipeReveal() }

/** Fecha a linha aberta quando o toque começa fora dela. O toque segue para quem o recebe: nada é consumido. */
internal fun Modifier.dismissRevealOnOutsideTap(reveal: SwipeReveal): Modifier =
    composed {
        var origin by remember { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
        onGloballyPositioned { origin = it.positionInWindow() }.pointerInput(reveal) {
            awaitPointerEventScope {
                while (true) {
                    val touch = awaitPointerEvent(PointerEventPass.Initial)
                    if (touch.type != PointerEventType.Press || reveal.openKey == null) continue
                    val inWindow = touch.changes.first().position + origin
                    if (!reveal.openBounds.contains(inWindow)) reveal.close()
                }
            }
        }
    }

/** A faixa onde o símbolo mora, atrás do começo da linha; com o nome escrito ao lado ela é mais larga. */
private val SymbolSlot = 64.dp
private val LabelledSlot = 112.dp

/** O símbolo mede isto (o da tela "Gestos": 22). */
private val SymbolSize = 24.dp

/** Passou desta fração da largura, soltar confirma; antes disso a linha volta. */
private const val COMMIT_FRACTION = 0.35f

/** Um arremesso mais rápido que isto (px/s) confirma, desde que a linha já tenha andado um pouco. */
private const val FLING_VELOCITY = 1800f
private val FlingMinimum = 24.dp

private const val SYMBOL_REST_SCALE = 0.4f
private const val SYMBOL_POP_SCALE = 1.25f

/** Quanto tempo o dedo para além do limite até a linha abrir: um limiar do gesto, não uma transição, então fica fora da escala. */
internal const val HOLD_MS = 400L

/** A linha aberta mostra as escolhas até aqui (~184 dp, a medida da prancha). */
internal val REVEAL_WIDTH = 184.dp

/** O dedo que anda menos que isto desde que parou ainda está parado: o toque treme. */
private val HoldSlop = 6.dp

/**
 * A linha que desliza. [right] é a ação de arrastar para a direita (o símbolo fica na ponta de começo) e [left] a de arrastar
 * para a esquerda; uma ausente trava aquele lado. [arriving] diz que a linha acaba de chegar de outro grupo (ou voltou de uma
 * recusa do servidor): ela abre a altura em vez de aparecer de uma vez. [onCommit] só é chamado com a linha já fora da tela e
 * fechada (ou de volta ao lugar, com [rightExit] em [SwipeExit.Return]), e é aí que o item muda de grupo.
 *
 * [hold] são as escolhas do "segurar" (vazio desliga): [onChoose] recebe o índice da escolhida depois que a linha sai ou volta.
 * [key] identifica a linha em [reveal]. [labelled] escreve o nome da ação ao lado do símbolo.
 */
@Composable
internal fun SwipeableRow(
    right: SwipeVisual?,
    left: SwipeVisual?,
    arriving: Boolean,
    onCommit: (SwipeDirection) -> Unit,
    modifier: Modifier = Modifier,
    rightExit: SwipeExit = SwipeExit.Fly,
    hold: List<HoldChoice> = emptyList(),
    onChoose: (Int) -> Unit = {},
    key: Any = Unit,
    reveal: SwipeReveal = rememberSwipeReveal(),
    labelled: Boolean = false,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val slot = with(density) { (if (labelled) LabelledSlot else SymbolSlot).toPx() }
    val flingMinimum = with(density) { FlingMinimum.toPx() }
    val revealWidth = with(density) { REVEAL_WIDTH.toPx() }
    val holdSlop = with(density) { HoldSlop.toPx() }
    var width by remember { mutableFloatStateOf(0f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val offset = remember { Animatable(0f) }
    val open = remember { Animatable(if (arriving) 0f else 1f) }
    var leaving by remember { mutableStateOf(false) }
    var dragging by remember { mutableStateOf(false) }
    var holdTick by remember { mutableIntStateOf(0) }
    var holdAnchor by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) {
        if (arriving) open.animateTo(1f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
    }
    val threshold = width * COMMIT_FRACTION
    val revealed = hold.isNotEmpty() && reveal.openKey == key
    val spring = spring<Float>(dampingRatio = 0.8f, stiffness = Motion.stiffness(Spring.StiffnessMedium))

    // Fechada de fora (toque fora, outra linha aberta): a linha volta ao lugar, a menos que esteja saindo ou sob o dedo.
    LaunchedEffect(revealed) {
        if (!revealed && !leaving && !dragging && offset.value > 0f) offset.animateTo(0f, spring)
    }

    // O dedo parado além do limite por HOLD_MS abre a linha; qualquer passo maior que a folga reinicia a espera.
    val pastThreshold = hold.isNotEmpty() && threshold > 0f && offset.value >= threshold
    LaunchedEffect(dragging, pastThreshold, holdTick) {
        if (dragging && pastThreshold && !revealed && !leaving) {
            delay(HOLD_MS)
            reveal.open(key, bounds)
            offset.animateTo(revealWidth, spring)
        }
    }

    fun leave(
        direction: SwipeDirection,
        exit: SwipeExit,
        then: () -> Unit,
    ) {
        leaving = true
        scope.launch {
            if (exit == SwipeExit.Fly) {
                val sign = if (direction == SwipeDirection.Right) 1f else -1f
                offset.animateTo(sign * (width + slot), tween(Motion.SWIPE_FLY_MS, easing = FastOutLinearInEasing))
                open.animateTo(0f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
            } else {
                offset.animateTo(0f, spring)
            }
            if (reveal.openKey == key) reveal.close()
            then()
            if (exit == SwipeExit.Fly) {
                // O item agora muda de lugar e esta linha sai da composição, o que cancela este escopo. Se duas composições depois
                // ela ainda está aqui, o item não saiu (a recusa do servidor chegou antes de a lista compor o grupo novo, ou a
                // lista o manteve): a linha volta com a altura e os gestos, sem depender de `arriving`.
                withFrameNanos { }
                withFrameNanos { }
                offset.snapTo(0f)
                open.animateTo(1f, tween(Motion.SWIPE_COLLAPSE_MS, easing = FastOutSlowInEasing))
            }
            leaving = false
        }
    }

    val dragState =
        rememberDraggableState { delta ->
            val lower = if (left != null) -width else 0f
            val upper = if (right != null || hold.isNotEmpty()) width else 0f
            scope.launch {
                val next = (offset.value + delta).coerceIn(lower, upper)
                offset.snapTo(next)
                if (abs(next - holdAnchor) > holdSlop) {
                    holdAnchor = next
                    holdTick++
                }
            }
        }
    val shown = if (offset.value >= 0f) right else left
    val progress = if (threshold > 0f) (abs(offset.value) / threshold).coerceIn(0f, 1f) else 0f
    val armed = progress >= 1f
    val pop by animateFloatAsState(
        targetValue = if (armed) SYMBOL_POP_SCALE else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Motion.stiffness(Spring.StiffnessMedium)),
        label = "swipe-pop",
    )

    fun track(coordinates: LayoutCoordinates) {
        bounds = coordinates.boundsInWindow()
        reveal.track(key, bounds)
    }

    Box(
        modifier
            .onSizeChanged { width = it.width.toFloat() }
            .onGloballyPositioned(::track)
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
                    ) +
                    hold.mapIndexed { index, choice ->
                        CustomAccessibilityAction(choice.visual.label) {
                            onChoose(index)
                            true
                        }
                    }
            },
    ) {
        if (revealed && offset.value > 0f) {
            // As escolhas moram atrás da linha, no começo; só recebem toque com a linha aberta.
            Row(
                Modifier
                    .fillMaxHeight()
                    .width(REVEAL_WIDTH)
                    .graphicsLayer { alpha = (offset.value / revealWidth).coerceIn(0f, 1f) },
                horizontalArrangement = Arrangement.Start,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                hold.forEachIndexed { index, choice ->
                    HoldChoiceButton(
                        choice = choice,
                        enabled = revealed && !leaving,
                        modifier = Modifier.weight(1f),
                        onClick = { leave(SwipeDirection.Right, choice.exit) { onChoose(index) } },
                    )
                }
            }
        } else if (shown != null && offset.value != 0f) {
            val toRight = offset.value > 0f
            Box(
                Modifier
                    .fillMaxHeight()
                    .width(with(density) { slot.toDp() })
                    .align(if (toRight) Alignment.CenterStart else Alignment.CenterEnd)
                    .graphicsLayer {
                        // Parado na ponta enquanto a linha o descobre; passada a faixa, vai junto com a borda da linha.
                        val ride = (abs(offset.value) - slot).coerceAtLeast(0f)
                        translationX = if (toRight) ride else -ride
                    }.clearAndSetSemantics {},
                contentAlignment = Alignment.Center,
            ) {
                Row(
                    Modifier.graphicsLayer {
                        val scale = (SYMBOL_REST_SCALE + (1f - SYMBOL_REST_SCALE) * progress) * pop
                        scaleX = scale
                        scaleY = scale
                        alpha = progress.coerceAtLeast(0.15f)
                    },
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SvgIcon(parts = shown.parts, size = SymbolSize, color = shown.color, strokeWidth = 1.75f)
                    if (labelled) Text(shown.label, color = shown.color, fontSize = 15.sp, lineHeight = 20.sp, maxLines = 1)
                }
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
                    onDragStarted = {
                        dragging = true
                        holdAnchor = offset.value
                    },
                    onDragStopped = { velocity ->
                        dragging = false
                        if (reveal.openKey == key && hold.isNotEmpty()) {
                            // A linha aberta: passou da metade fica aberta, deslizar de volta fecha sem mudar nada.
                            if (offset.value >= revealWidth / 2f) {
                                offset.animateTo(revealWidth, spring)
                            } else {
                                reveal.close()
                                offset.animateTo(0f, spring)
                            }
                            return@draggable
                        }
                        val travelled = offset.value
                        val direction = if (travelled > 0f) SwipeDirection.Right else SwipeDirection.Left
                        val allowed = if (direction == SwipeDirection.Right) right != null else left != null
                        val flung = abs(velocity) > FLING_VELOCITY && (velocity > 0f) == (travelled > 0f) && abs(travelled) > flingMinimum
                        if (allowed && travelled != 0f && (abs(travelled) >= threshold || flung)) {
                            leave(direction, if (direction == SwipeDirection.Right) rightExit else SwipeExit.Fly) { onCommit(direction) }
                        } else {
                            offset.animateTo(0f, spring)
                        }
                    },
                ),
        ) {
            content()
            if (revealed) {
                // Com a linha aberta, tocar nela só a fecha: o toque não chega ao detalhe.
                Box(
                    Modifier
                        .fillMaxSize()
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, role = Role.Button) {
                            reveal.close()
                        },
                )
            }
        }
    }
}

/** Uma escolha do "segurar": o símbolo e o nome, sem borda, na cor da ação. */
@Composable
private fun HoldChoiceButton(
    choice: HoldChoice,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Row(
        modifier
            .fillMaxHeight()
            .then(if (enabled) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(parts = choice.visual.parts, size = 20.dp, color = choice.visual.color, strokeWidth = 1.75f)
        Text(choice.visual.label, color = choice.visual.color, fontSize = 14.sp, lineHeight = 20.sp, maxLines = 1)
    }
}
