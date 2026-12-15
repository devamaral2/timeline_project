package app.braid.mobile.ui.tasks

import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.ui.chat.rememberReducedMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.ceil
import kotlin.math.floor

/**
 * Uma coluna da faixa: o [name] (nunca aparece na tela; o leitor de tela o diz com a contagem), o glifo, a contagem e o [tone], a
 * cor que a coluna toma quando a lista chega nela.
 */
internal class StatusTab<K>(
    val key: K,
    val name: String,
    val icon: List<SvgPart>,
    val iconStroke: Float,
    val count: Int,
    val tone: Color,
)

/** O seletor "1 · Glifos": 4 dp de margem e 48 dp de colunas mais o fio de 1 dp; o arrasto que começa aí troca de página. */
private val StripTopMargin = 4.dp
private val StripHeight = 48.dp
private val StripHairline = 1.dp
private val GlyphSize = 20.dp
private val IndicatorHeight = 2.dp

/** O `easeOutQuart` do canvas: a lista assenta rápido e termina devagar. */
private val EaseOutQuart = Easing { fraction -> 1f - (1f - fraction).let { it * it * it * it } }

/**
 * A posição da lista em páginas e a página aberta. O dedo move [position] direto; soltar (ou tocar numa coluna) a leva à página
 * onde ela assenta, com os tempos `Motion.PAGE_SETTLE*` (`300 + 90 · páginas`, até 520 ms antes da escala). Com movimento reduzido
 * ela salta. [target] é a página aberta (a que o leitor de tela anuncia), e muda ao soltar, não durante o arrasto.
 */
@Stable
internal class StatusPagerState(
    val count: Int,
    private val scope: CoroutineScope,
    private val reduced: Boolean,
) {
    var position by mutableFloatStateOf(0f)
        private set
    var target by mutableIntStateOf(0)
        private set
    private var base = 0f
    private var job: Job? = null

    fun dragStart() {
        job?.cancel()
        base = position
    }

    fun dragTo(
        dragPx: Float,
        widthPx: Float,
    ) {
        position = pageDragPosition(base, dragPx, widthPx, count)
    }

    /** Soltou: [velocity] é a do dedo em dp por milissegundo (negativa para a esquerda). */
    fun release(velocity: Float) = goTo(settleTarget(position, velocity, count))

    fun goTo(page: Int) {
        target = page
        job?.cancel()
        if (reduced) {
            position = page.toFloat()
            return
        }
        val from = position
        job =
            scope.launch {
                animate(
                    initialValue = from,
                    targetValue = page.toFloat(),
                    animationSpec =
                        tween(
                            settleMs(from, page, Motion.PAGE_SETTLE_MS, Motion.PAGE_SETTLE_STEP_MS, Motion.PAGE_SETTLE_MAX_MS),
                            easing = EaseOutQuart,
                        ),
                ) { value, _ -> position = value }
            }
    }
}

@Composable
internal fun rememberStatusPagerState(count: Int): StatusPagerState {
    val scope = rememberCoroutineScope()
    val reduced = rememberReducedMotion()
    return remember(count) { StatusPagerState(count, scope, reduced) }
}

/**
 * De onde um arrasto horizontal troca de status. Começando na faixa ou a menos de [PAGE_EDGE_DP] de uma borda ([pageDragZone] é
 * [PageDragZone.Page]) ele troca de status na passada Initial, antes das linhas: a linha (o gesto com paradas) olha o arrasto na
 * passada Main e perderia as bordas. Começando no resto do painel ([PageDragZone.Content]) o seletor espera na passada Main, depois
 * dos filhos: se a linha sob o dedo (ou uma rolagem horizontal) tomou o movimento ele já vem consumido e o seletor larga; se
 * ninguém tomou (o vazio do painel, o espaço abaixo de uma lista curta, uma linha sem gesto) o seletor toma e troca de status. Antes
 * de tomar o movimento tem de ser mais horizontal que vertical ([pageDragStep]), para a rolagem e o puxar para recarregar seguirem
 * inteiros. Um toque (sem andar) nunca é tomado: botões e linhas seguem com o clique deles.
 */
private fun Modifier.statusPageDrag(state: StatusPagerState): Modifier =
    pointerInput(state) {
        val slop = viewConfiguration.touchSlop
        val stripPx = (StripTopMargin + StripHeight + StripHairline).toPx()
        val edgePx = PAGE_EDGE_DP.dp.toPx()
        val dpPerPx = 1f / density
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val zone = pageDragZone(down.position.x, down.position.y, size.width.toFloat(), stripPx, edgePx)
            val pass = if (zone == PageDragZone.Page) PointerEventPass.Initial else PointerEventPass.Main
            val tracker = VelocityTracker()
            tracker.addPointerInputChange(down)
            var dragX = 0f
            var dragY = 0f
            var dragging = false
            while (true) {
                val pointers = awaitPointerEvent(pass)
                val change = pointers.changes.firstOrNull { it.id == down.id }
                if (change == null) {
                    if (dragging) state.release(0f)
                    break
                }
                tracker.addPointerInputChange(change)
                if (change.changedToUpIgnoreConsumed()) {
                    if (dragging) {
                        change.consume()
                        // Pixels por segundo do dedo viram dp por milissegundo.
                        state.release(tracker.calculateVelocity().x * dpPerPx / 1000f)
                    }
                    break
                }
                val delta = change.positionChange()
                dragX += delta.x
                dragY += delta.y
                if (!dragging) {
                    when (pageDragStep(dragX, dragY, slop, consumed = !dragging && change.isConsumed)) {
                        PageDragStep.Yield -> break
                        PageDragStep.Take -> {
                            dragging = true
                            state.dragStart()
                        }
                        PageDragStep.Wait -> Unit
                    }
                }
                if (dragging) {
                    state.dragTo(dragX, size.width.toFloat())
                    change.consume()
                }
            }
        }
    }

/**
 * O seletor de status e as páginas (spec "Deslizar com paradas", canvas "1 · Glifos"): uma faixa de colunas de largura igual, cada
 * uma com o glifo e a contagem e **sem nome**, e embaixo a lista como um trilho de painéis, um por status, cada um com a rolagem
 * dele. Arrastar a faixa, uma borda da tela ou o vazio de um painel (fora das linhas) anda o trilho com o dedo; soltar assenta pela posição e pela velocidade; tocar numa
 * coluna anda até ela. [panel] desenha o painel de índice `i`; só os painéis que aparecem estão compostos. [landingKey] é a coluna
 * para onde uma linha está indo: ela toma a cor da ação ([landingColor]) enquanto a linha fecha. O leitor de tela ouve "Reservadas, 3".
 */
@Composable
internal fun <K> StatusPager(
    tabs: List<StatusTab<K>>,
    modifier: Modifier = Modifier,
    landingKey: K? = null,
    landingColor: Color = Color.Unspecified,
    /** O respiro no pé de cada painel, para a barra inferior e a gaveta de execução não cobrirem a última linha. */
    bottomPadding: Dp = 0.dp,
    panel: @Composable ColumnScope.(index: Int) -> Unit,
) {
    val count = tabs.size
    val state = rememberStatusPagerState(count)
    // Cada painel guarda a rolagem dele, mesmo fora da tela.
    val scrolls = List(count) { rememberScrollState() }
    val visible by remember(state) {
        derivedStateOf {
            val low = floor(state.position).toInt().coerceIn(0, count - 1)
            val high = ceil(state.position).toInt().coerceIn(0, count - 1)
            low..high
        }
    }
    Column(modifier.statusPageDrag(state)) {
        StatusStrip(tabs, state, landingKey, landingColor)
        Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) {
            for (index in visible) {
                key(index) {
                    Column(
                        Modifier
                            .fillMaxSize()
                            .graphicsLayer { translationX = (index - state.position) * size.width }
                            .verticalScroll(scrolls[index])
                            .padding(start = 20.dp, end = 20.dp, bottom = bottomPadding),
                    ) {
                        panel(index)
                    }
                }
            }
        }
    }
}

@Composable
private fun <K> StatusStrip(
    tabs: List<StatusTab<K>>,
    state: StatusPagerState,
    landingKey: K?,
    landingColor: Color,
) {
    val indicatorColor = MaterialTheme.colorScheme.onBackground
    Box(
        Modifier
            .fillMaxWidth()
            .padding(start = 20.dp, end = 20.dp, top = StripTopMargin)
            .height(StripHeight + StripHairline),
    ) {
        Row(Modifier.fillMaxWidth().height(StripHeight).selectableGroup()) {
            tabs.forEachIndexed { index, tab ->
                StatusStripItem(
                    tab = tab,
                    index = index,
                    state = state,
                    landingColor = if (landingKey != null && tab.key == landingKey) landingColor else Color.Unspecified,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        Box(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .height(StripHairline)
                .background(hairlineColor()),
        )
        // O fio de 2 dp: lê a posição só ao desenhar, então andar o dedo não recompõe a faixa.
        Box(
            Modifier
                .fillMaxSize()
                .drawBehind {
                    val indicator = statusIndicator(state.position, tabs.size)
                    val width = indicator.width.dp.toPx()
                    val height = IndicatorHeight.toPx()
                    drawRoundRect(
                        color = indicatorColor,
                        topLeft = Offset(indicator.center * size.width - width / 2f, size.height - height),
                        size = Size(width, height),
                        cornerRadius = CornerRadius(height / 2f),
                    )
                },
        )
    }
}

@Composable
private fun <K> StatusStripItem(
    tab: StatusTab<K>,
    index: Int,
    state: StatusPagerState,
    landingColor: Color,
    modifier: Modifier = Modifier,
) {
    val faint = braidTokens().faint
    // A coluna aberta toma a cor do status e a deixa de volta ao cinza conforme a lista se afasta, junto com o dedo.
    val openness = activeness(state.position, index)
    val landing by animateFloatAsState(
        if (landingColor != Color.Unspecified) 1f else 0f,
        tween(Motion.SWIPE_SNAP_MS),
        label = "tab-landing",
    )
    val resting = lerp(faint, tab.tone, openness)
    // A cor da ação entra suave e sai de uma vez, quando a linha termina de chegar.
    val tone = if (landingColor != Color.Unspecified) lerp(resting, landingColor, landing) else resting
    Box(
        modifier
            .fillMaxHeight()
            .selectable(selected = state.target == index, role = Role.Tab, onClick = { state.goTo(index) })
            .clearAndSetSemantics { contentDescription = "${tab.name}, ${tab.count}" },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(
                tab.icon,
                size = GlyphSize,
                color = tone,
                strokeWidth = tab.iconStroke,
                modifier =
                    Modifier.graphicsLayer {
                        glyphScale(openness).let {
                            scaleX = it
                            scaleY = it
                        }
                    },
            )
            Text(
                tab.count.toString(),
                color = tone,
                fontFamily = BraidMonoFont,
                fontSize = 13.sp,
                lineHeight = 16.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
            )
        }
    }
}

/** A linha de vazio de um painel sem linhas: "Nenhuma tarefa aqui." / "Nenhuma thread aqui.". */
@Composable
internal fun StatusTabEmpty(text: String) {
    Text(
        text = text,
        modifier = Modifier.fillMaxWidth().padding(vertical = 18.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
