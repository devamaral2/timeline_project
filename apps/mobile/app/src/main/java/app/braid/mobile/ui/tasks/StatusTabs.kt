package app.braid.mobile.ui.tasks

import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.ui.chat.rememberReducedMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Um segmento do cabeçalho: o [name] (o título quando aberto; o leitor de tela o diz com a contagem), o glifo, a contagem e o [tone],
 * a cor da barra do status. [detail] é a conta por extenso ("12 de 25"), à direita do título e no lugar do número para o leitor de tela.
 */
internal class StatusTab<K>(
    val key: K,
    val name: String,
    val icon: List<SvgPart>,
    val iconStroke: Float,
    val count: Int,
    val tone: Color,
    val detail: String? = null,
)

/**
 * Como as colunas do cabeçalho se medem: [Equal] é uma largura igual por coluna (Tarefas e Execuções); [Content] parte da largura do
 * que a coluna leva (o glifo e a contagem) mais 14 dp de cada lado e cresce por igual com o espaço que sobra, 4 dp entre as colunas
 * (Artefatos, ADR 0048); sem sobra a faixa rola de lado.
 */
internal enum class StatusSizing { Equal, Content }

/**
 * O cabeçalho "D · Proporção" (canvas `StatusDTarefas`): 10 dp de respiro, o título de 28 dp, 6 dp e as barras de 52 dp; o arrasto
 * que começa aí troca de página.
 */
private val HeaderTopPadding = 10.dp
private val TitleHeight = 28.dp
private val BarsTopMargin = 6.dp
private val SegmentHeight = 52.dp
private val SegmentTopPadding = 4.dp
private val SegmentGap = 9.dp
private val BarHeightClosed = 4.dp
private val GlyphSize = 16.dp

/** O `easeOutQuart` do canvas: a lista assenta rápido e termina devagar. */
private val EaseOutQuart = Easing { fraction -> 1f - (1f - fraction).let { it * it * it * it } }

/**
 * A posição da lista em páginas e a página aberta. O dedo move [position] direto; soltar (ou tocar num segmento) a leva à página
 * onde ela assenta, com os tempos `Motion.PAGE_SETTLE*` (`300 + 90 · páginas`, até 520 ms antes da escala). Com movimento reduzido
 * ela salta. [target] é a página aberta (a que o leitor de tela anuncia), e muda ao soltar, não durante o arrasto.
 */
@Stable
internal class StatusPagerState(
    val count: Int,
    private val scope: CoroutineScope,
    private val reduced: Boolean,
    initialPage: Int = 0,
) {
    var position by mutableFloatStateOf(initialPage.toFloat())
        private set
    var target by mutableIntStateOf(initialPage)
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
internal fun rememberStatusPagerState(
    count: Int,
    initialPage: Int = 0,
): StatusPagerState {
    val scope = rememberCoroutineScope()
    val reduced = rememberReducedMotion()
    return remember(count) { StatusPagerState(count, scope, reduced, initialPage.coerceIn(0, maxOf(count - 1, 0))) }
}

/**
 * Se alguém sob o dedo já tomou este movimento (a linha com gesto, uma rolagem). O toque que desce não conta: um botão ou uma linha
 * sem gesto o toma só para saber do clique, e o arrasto que começa ali ainda é de quem andar de lado.
 */
internal fun PointerInputChange.takenByChild(): Boolean = isConsumed && !changedToDownIgnoreConsumed()

/**
 * De onde um arrasto horizontal troca de status. Começando no cabeçalho ou a menos de [PAGE_EDGE_DP] de uma borda ([pageDragZone] é
 * [PageDragZone.Page]) ele troca de status na passada Initial, antes das linhas: a linha (o gesto com paradas) olha o arrasto na
 * passada Main e perderia as bordas. Começando no resto do painel ([PageDragZone.Content]) o seletor espera na passada Main, depois
 * dos filhos: se a linha sob o dedo (ou uma rolagem horizontal) tomou o movimento ele já vem consumido e o seletor larga; se
 * ninguém tomou (o vazio do painel, o espaço abaixo de uma lista curta, uma linha sem gesto) o seletor toma e troca de status. Antes
 * de tomar o movimento tem de ser mais horizontal que vertical ([pageDragStep]), para a rolagem e o puxar para recarregar seguirem
 * inteiros. Um toque (sem andar) nunca é tomado: botões e linhas seguem com o clique deles. Com a medida [StatusSizing.Content] o
 * arrasto que começa nas barras (fora das bordas) é da faixa, que rola de lado: o seletor nem o olha.
 */
private fun Modifier.statusPageDrag(
    state: StatusPagerState,
    sizing: StatusSizing,
): Modifier =
    pointerInput(state, sizing) {
        val slop = viewConfiguration.touchSlop
        val barsTopPx = (HeaderTopPadding + TitleHeight + BarsTopMargin).toPx()
        val stripPx = barsTopPx + SegmentHeight.toPx()
        val edgePx = PAGE_EDGE_DP.dp.toPx()
        val dpPerPx = 1f / density
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            // Na faixa de largura pelo conteúdo as barras rolam de lado com o dedo: o arrasto que começa nelas não troca de status.
            val scrollingTop = if (sizing == StatusSizing.Content) barsTopPx else null
            val zone = pageDragZone(down.position.x, down.position.y, size.width.toFloat(), stripPx, edgePx, scrollingTop)
            if (zone == PageDragZone.Strip) return@awaitEachGesture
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
                    when (pageDragStep(dragX, dragY, slop, consumed = change.takenByChild())) {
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
 * O seletor de status e as páginas (spec "Deslizar com paradas", canvas "D · Proporção"): um cabeçalho com o nome do status aberto
 * e uma barra de segmentos, um por status, de largura proporcional à contagem, cada um com o glifo e a contagem, e embaixo a lista como um trilho de painéis, um por status, cada um com a rolagem
 * dele. Arrastar o cabeçalho, uma borda da tela ou o vazio de um painel (fora das linhas) anda o trilho com o dedo; soltar assenta pela posição e pela velocidade; tocar num
 * segmento anda até ele. [panel] desenha o painel de índice `i`; só os painéis que aparecem estão compostos. [landingKey] é o segmento
 * para onde uma linha está indo: ela toma a cor da ação ([landingColor]) enquanto a linha fecha. O leitor de tela ouve "Reservadas, 3".
 *
 * [initialPage] é a página que abre e [onPageChange] diz a página aberta cada vez que ela muda depois da abertura (Artefatos guarda o
 * tipo aberto fora do seletor). Com [sizing] [StatusSizing.Content] as colunas medem o que levam, e a faixa que passa da vista anda
 * de lado, só pelo código, mantendo a coluna aberta à vista; o segmento marca a aberta, não há fio medido por baixo.
 */
@Composable
internal fun <K> StatusPager(
    tabs: List<StatusTab<K>>,
    modifier: Modifier = Modifier,
    landingKey: K? = null,
    landingColor: Color = Color.Unspecified,
    /** O respiro no pé de cada painel, para a barra inferior e a gaveta de execução não cobrirem a última linha. */
    bottomPadding: Dp = 0.dp,
    initialPage: Int = 0,
    onPageChange: ((Int) -> Unit)? = null,
    sizing: StatusSizing = StatusSizing.Equal,
    panel: @Composable ColumnScope.(index: Int) -> Unit,
) {
    val count = tabs.size
    val state = rememberStatusPagerState(count, initialPage)
    val changed by rememberUpdatedState(onPageChange)
    LaunchedEffect(state) { snapshotFlow { state.target }.drop(1).collect { changed?.invoke(it) } }
    // Cada painel guarda a rolagem dele, mesmo fora da tela.
    val scrolls = List(count) { rememberScrollState() }
    val visible by remember(state) {
        derivedStateOf {
            val low = floor(state.position).toInt().coerceIn(0, count - 1)
            val high = ceil(state.position).toInt().coerceIn(0, count - 1)
            low..high
        }
    }
    Column(modifier.statusPageDrag(state, sizing)) {
        StatusStrip(tabs, state, landingKey, landingColor, sizing)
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
    sizing: StatusSizing,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = HeaderTopPadding)) {
        // Os títulos ficam um sobre o outro; cada um lê a posição só ao desenhar, então andar o dedo não recompõe o cabeçalho.
        Box(Modifier.fillMaxWidth().height(TitleHeight).clearAndSetSemantics { }) {
            tabs.forEachIndexed { index, tab ->
                Row(
                    Modifier.fillMaxWidth().graphicsLayer {
                        val open = activeness(state.position, index)
                        alpha = titleAlpha(open)
                        translationY = titleOffsetDp(open).dp.toPx()
                    },
                ) {
                    Text(
                        tab.name,
                        Modifier.weight(1f).alignByBaseline(),
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = 18.sp,
                        lineHeight = 26.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                    )
                    if (tab.detail != null) {
                        Text(
                            tab.detail,
                            Modifier.alignByBaseline(),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(BarsTopMargin))
        if (sizing == StatusSizing.Content) {
            ContentSegments(tabs, state, landingKey, landingColor)
        } else {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val widths = segmentWidths(tabs.size, maxWidth.value)
                Row(
                    Modifier.fillMaxWidth().selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(SEGMENT_GAP_DP.dp),
                ) {
                    tabs.forEachIndexed { index, tab ->
                        StatusSegment(
                            tab = tab,
                            index = index,
                            state = state,
                            landingColor = if (landingKey != null && tab.key == landingKey) landingColor else Color.Unspecified,
                            modifier = Modifier.width(widths[index].dp),
                        )
                    }
                }
            }
        }
    }
}

/**
 * As colunas pelo conteúdo (Artefatos): cada uma parte do glifo e da contagem mais [CONTENT_TAB_PADDING_DP] de cada lado e cresce
 * por igual com a sobra da vista, então os segmentos preenchem a faixa toda, a [SEGMENT_GAP_DP] uma da outra ([ContentRow]); sem
 * sobra elas ficam na largura delas. O dedo rola a faixa de lado (o arrasto que começa nela não troca de status) e tocar numa coluna a
 * abre; abrir uma coluna, por toque ou página, leva a faixa até ela: a aberta fica no meio da vista, presa nas pontas
 * ([contentScrollOffset], sobre as larguras medidas).
 */
@Composable
private fun <K> ContentSegments(
    tabs: List<StatusTab<K>>,
    state: StatusPagerState,
    landingKey: K?,
    landingColor: Color,
) {
    val density = LocalDensity.current
    val reduced = rememberReducedMotion()
    val gapPx = with(density) { SEGMENT_GAP_DP.dp.toPx() }
    val widths = remember(tabs.size) { mutableStateListOf<Float>().apply { repeat(tabs.size) { add(0f) } } }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val viewportPx = with(density) { maxWidth.toPx() }
        val scroll = rememberScrollState()
        LaunchedEffect(tabs.size, viewportPx, reduced) {
            snapshotFlow {
                val sizes = widths.toList()
                if (sizes.any { it <= 0f }) {
                    null
                } else {
                    val index = state.position.roundToInt().coerceIn(0, tabs.size - 1)
                    val boxes = contentTabBoxes(sizes, gapPx)
                    contentScrollOffset(boxes[index], viewportPx, contentStripWidth(sizes, viewportPx, gapPx)).roundToInt()
                }
            }.filterNotNull().collect { offset -> if (reduced) scroll.scrollTo(offset) else scroll.animateScrollTo(offset) }
        }
        ContentRow(
            viewportPx = viewportPx,
            gapPx = gapPx,
            modifier = Modifier.horizontalScroll(scroll).selectableGroup(),
        ) {
            tabs.forEachIndexed { index, tab ->
                StatusSegment(
                    tab = tab,
                    index = index,
                    state = state,
                    landingColor = if (landingKey != null && tab.key == landingKey) landingColor else Color.Unspecified,
                    modifier =
                        Modifier.onSizeChanged { size ->
                            if (widths[index] !=
                                size.width.toFloat()
                            ) {
                                widths[index] = size.width.toFloat()
                            }
                        },
                    contentPadding = CONTENT_TAB_PADDING_DP.dp,
                )
            }
        }
    }
}

/**
 * A fileira das colunas pelo conteúdo: cada filha mede a largura natural dela (`maxIntrinsicWidth`) e recebe a mesma parte do que
 * sobra da vista de [viewportPx] ([contentColumnWidths]), com [gapPx] entre elas; a fileira tem a largura das colunas, a da vista ou
 * mais (e aí o `horizontalScroll` de fora a rola). É o `flex: 1 0 auto` da faixa do web.
 */
@Composable
private fun ContentRow(
    viewportPx: Float,
    gapPx: Float,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Layout(content, modifier) { measurables, constraints ->
        val height = SegmentHeight.roundToPx()
        val naturals = measurables.map { it.maxIntrinsicWidth(height).toFloat() }
        val columns = contentColumnWidths(naturals, viewportPx, gapPx).map { it.roundToInt() }
        val gap = gapPx.roundToInt()
        val placeables = measurables.mapIndexed { index, measurable -> measurable.measure(Constraints.fixed(columns[index], height)) }
        val total = columns.sum() + gap * maxOf(columns.size - 1, 0)
        layout(constraints.constrainWidth(maxOf(total, viewportPx.roundToInt())), height) {
            var x = 0
            placeables.forEach { placeable ->
                placeable.placeRelative(x, 0)
                x += placeable.width + gap
            }
        }
    }
}

@Composable
private fun <K> StatusSegment(
    tab: StatusTab<K>,
    index: Int,
    state: StatusPagerState,
    landingColor: Color,
    modifier: Modifier = Modifier,
    /** O respiro dos dois lados do glifo e da contagem na medida pelo conteúdo; o segmento e a área de toque cobrem a coluna inteira. */
    contentPadding: Dp = 0.dp,
) {
    val colors = MaterialTheme.colorScheme
    val faint = braidTokens().faint
    // O segmento aberto ganha corpo e cor conforme a lista chega nele, junto com o dedo.
    val openness = activeness(state.position, index)
    val landing by animateFloatAsState(
        if (landingColor != Color.Unspecified) 1f else 0f,
        tween(Motion.SWIPE_SNAP_MS),
        label = "tab-landing",
    )
    val resting = lerp(faint, colors.onBackground, openness)
    // A cor da ação entra suave e sai de uma vez, quando a linha termina de chegar.
    val tone = if (landingColor != Color.Unspecified) lerp(resting, landingColor, landing) else resting
    Column(
        modifier
            .height(SegmentHeight)
            .selectable(selected = state.target == index, role = Role.Tab, onClick = { state.goTo(index) })
            .clearAndSetSemantics { contentDescription = "${tab.name}, ${tab.detail ?: tab.count}" }
            .padding(top = SegmentTopPadding),
        verticalArrangement = Arrangement.spacedBy(SegmentGap),
        // O glifo e a contagem ficam no centro da coluna, não no começo dela; a barra ocupa a coluna inteira.
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .padding(top = barTopMarginDp(openness).dp)
                .fillMaxWidth()
                .height(barHeightDp(openness).dp)
                .background(lerp(colors.background, tab.tone, barToneFraction(openness)), RoundedCornerShape(BarHeightClosed)),
        )
        Row(
            Modifier.padding(horizontal = contentPadding),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(tab.icon, size = GlyphSize, color = tone, strokeWidth = tab.iconStroke)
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
