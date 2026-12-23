package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.domain.artifact.ViewGoal
import app.braid.mobile.domain.artifact.ViewMeasure
import kotlin.math.roundToInt

// Os blocos que são desenhos: as faixas, a escala, o trajeto, as barras e a linha.

/** A média de cada medida marcada entre o mínimo e o máximo. */
@Composable
internal fun RangesView(block: ViewBlock.Ranges) {
    val faint = documentTokens().faint
    val track = MaterialTheme.colorScheme.outline
    val ink = MaterialTheme.colorScheme.onBackground
    Column {
        HorizontalDivider(color = hairlineColor())
        block.items.forEach { range ->
            Column(
                Modifier.fillMaxWidth().padding(vertical = 12.dp).semantics(mergeDescendants = true) {},
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        range.label,
                        Modifier.weight(1f).alignByBaseline(),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                    )
                    Mono(range.value, Modifier.alignByBaseline())
                }
                Canvas(Modifier.fillMaxWidth().padding(horizontal = 4.dp).height(4.dp)) {
                    drawRoundRect(track, cornerRadius = CornerRadius(2.dp.toPx()))
                    drawCircle(ink, radius = 4.dp.toPx(), center = Offset(size.width * range.position.toFloat() / PERCENT, size.height / 2))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Mono("mín ${range.min}", size = 11f, color = faint, weight = FontWeight.Normal, lineHeight = 16f)
                    Mono("máx ${range.max}", size = 11f, color = faint, weight = FontWeight.Normal, lineHeight = 16f)
                }
            }
            HorizontalDivider(color = hairlineColor())
        }
    }
}

/** Cada medida em [ViewBlock.Scale.max] segmentos. */
@Composable
internal fun ScaleView(block: ViewBlock.Scale) {
    val density = LocalDensity.current
    // As colunas de 90 e 34 do web, que crescem com o tamanho da letra.
    val nameWidth = with(density) { 90.sp.toDp() }
    val valueWidth = with(density) { 34.sp.toDp() }
    Column {
        block.items.forEach { item ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 36.dp)
                    .clearAndSetSemantics { contentDescription = "${item.label}: ${item.value} de ${block.max}" },
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    item.label,
                    Modifier.width(nameWidth),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    repeat(block.max) { step ->
                        val filled = (PERCENT * (item.amount - step).coerceIn(0.0, 1.0)).roundToInt()
                        Bar(
                            fraction = filled / PERCENT,
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.weight(1f),
                            height = 6.dp,
                            radius = 2.dp,
                            fillRadius = 0.dp,
                        )
                    }
                }
                Mono(item.value, Modifier.width(valueWidth), textAlign = TextAlign.End)
            }
        }
    }
}

private val ROUTE_MAX_HEIGHT = 260.dp
private const val ROUTE_LINE_WIDTH = 3f
private const val ROUTE_DOT_RADIUS = 5f
private const val ROUTE_START_STROKE = 2.5f

/** O trajeto sem mapa: a linha na cor do tipo, a largada vazada e a chegada cheia, nas unidades da caixa do bloco. */
@Composable
internal fun RouteView(block: ViewBlock.Route) {
    if (block.points.size < 2 || block.width <= 0 || block.height <= 0) return
    val shape = RoundedCornerShape(12.dp)
    val card = MaterialTheme.colorScheme.surface
    val ink = MaterialTheme.colorScheme.onBackground
    val line = viewColor(ViewColor.Type)
    val path =
        remember(block.points) {
            Path().apply {
                block.points.forEachIndexed { index, point ->
                    if (index == 0) moveTo(point.x.toFloat(), point.y.toFloat()) else lineTo(point.x.toFloat(), point.y.toFloat())
                }
            }
        }
    val boxWidth = block.width.toFloat()
    val boxHeight = block.height.toFloat()
    Box(
        Modifier
            .fillMaxWidth()
            .background(card, shape)
            .border(1.dp, hairlineColor(), shape)
            .clip(shape),
    ) {
        Canvas(
            Modifier
                .fillMaxWidth()
                .heightIn(max = ROUTE_MAX_HEIGHT)
                .aspectRatio(boxWidth / boxHeight)
                .semantics { contentDescription = block.say ?: "Trajeto" },
        ) {
            val factor = minOf(size.width / boxWidth, size.height / boxHeight)
            translate((size.width - boxWidth * factor) / 2, (size.height - boxHeight * factor) / 2) {
                scale(factor, factor, pivot = Offset.Zero) {
                    drawPath(path, line, style = Stroke(ROUTE_LINE_WIDTH, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    val start = block.points.first().let { Offset(it.x.toFloat(), it.y.toFloat()) }
                    val end = block.points.last().let { Offset(it.x.toFloat(), it.y.toFloat()) }
                    drawCircle(card, ROUTE_DOT_RADIUS, start)
                    drawCircle(ink, ROUTE_DOT_RADIUS, start, style = Stroke(ROUTE_START_STROKE))
                    drawCircle(ink, ROUTE_DOT_RADIUS, end)
                }
            }
        }
    }
}

private val PLOT_HEIGHT = 120.dp
private val VALUE_ROOM = 18.dp
private val BAR_MAX_WIDTH = 24.dp
private const val BAR_SHARE = 0.72f

/** Até quantas barras todas têm o valor escrito. */
private const val BARS_ALL_WRITTEN = 8

private fun dash(length: Float) = PathEffect.dashPathEffect(floatArrayOf(length, length))

/** Os mesmos números em texto, para quem ouve a tela em vez de vê-la. */
private fun spokenPlot(
    items: List<ViewMeasure>,
    goal: ViewGoal?,
): String {
    val values = items.joinToString("; ") { "${it.label}: ${it.text}" }
    return if (goal == null) values else "$values. Meta: ${goal.text}"
}

@Composable
private fun GoalText(goal: ViewGoal) {
    Text("Meta: ${goal.text}", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp)
}

@Composable
private fun PlotLabel(
    text: String,
    modifier: Modifier = Modifier,
    align: TextAlign = TextAlign.Start,
) {
    Text(
        text,
        modifier,
        color = documentTokens().faint,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        textAlign = align,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** Barras a partir do zero, com o valor em cima e a meta como um fio tracejado. Valor negativo fica no zero. */
@Composable
internal fun BarsView(block: ViewBlock.Bars) {
    val items = block.items
    if (items.isEmpty()) return
    val top = maxOf(items.maxOf { it.value }, block.goal?.value ?: 0.0).takeIf { it > 0 } ?: 1.0
    val goalColor = MaterialTheme.colorScheme.onSurfaceVariant
    val hairline = hairlineColor()
    val barColor = viewColor(ViewColor.Type)
    val goal = block.goal?.value?.takeIf { it > 0 }
    // Com muitas barras os valores se atropelariam: só o maior e o último ficam escritos.
    val highest = items.indices.maxBy { items[it].value }
    Column(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spokenPlot(items, block.goal) },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().height(PLOT_HEIGHT + VALUE_ROOM).drawBehind {
                drawLine(hairline, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                if (goal != null) {
                    val y = size.height - PLOT_HEIGHT.toPx() * (goal / top).toFloat()
                    drawLine(goalColor, Offset(0f, y), Offset(size.width, y), 1.dp.toPx(), pathEffect = dash(4.dp.toPx()))
                }
            },
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            items.forEachIndexed { index, item ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (items.size <= BARS_ALL_WRITTEN || index == highest || index == items.lastIndex) {
                        Mono(
                            item.text,
                            Modifier.wrapContentWidth(unbounded = true),
                            size = 11f,
                            weight = FontWeight.Normal,
                            lineHeight = 16f,
                        )
                    }
                    // A caixa de fora dá os 72% da coluna; a de dentro para nos 24 dp (`fillMaxWidth` sozinho ignoraria o teto).
                    Box(Modifier.fillMaxWidth(BAR_SHARE), contentAlignment = Alignment.Center) {
                        Box(
                            Modifier
                                .widthIn(max = BAR_MAX_WIDTH)
                                .fillMaxWidth()
                                .heightIn(min = 2.dp)
                                .height(PLOT_HEIGHT * (item.value.coerceAtLeast(0.0) / top).toFloat())
                                .background(barColor, RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)),
                        )
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            items.forEach { PlotLabel(it.label, Modifier.weight(1f), TextAlign.Center) }
        }
        block.goal?.let { GoalText(it) }
    }
}

private val LINE_PAD = 8.dp

private fun nearest(
    x: Float,
    width: Float,
    pad: Float,
    count: Int,
): Int = ((x - pad) / (width - pad * 2) * (count - 1)).roundToInt().coerceIn(0, count - 1)

/**
 * Linha de uma série só, na faixa dos próprios valores (uma tendência pequena sumiria a partir do zero). Tocar ou arrastar de
 * lado mostra o ponto; em repouso, a leitura é a do último.
 */
@Composable
internal fun LineView(block: ViewBlock.Line) {
    val items = block.items
    if (items.isEmpty()) return
    var picked by remember(items) { mutableIntStateOf(items.lastIndex) }
    val all = items.map { it.value } + listOfNotNull(block.goal?.value)
    val low = all.min()
    val span = (all.max() - low).takeIf { it > 0 } ?: 1.0
    val line = viewColor(ViewColor.Type)
    val hairline = hairlineColor()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val background = MaterialTheme.colorScheme.background
    Column(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spokenPlot(items, block.goal) },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(items[picked].label, Modifier.weight(1f).alignByBaseline(), color = muted, fontSize = 13.sp, lineHeight = 20.sp)
            Mono(items[picked].text, Modifier.alignByBaseline())
        }
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(PLOT_HEIGHT)
                .pointerInput(items) {
                    detectTapGestures { picked = nearest(it.x, size.width.toFloat(), LINE_PAD.toPx(), items.size) }
                }.pointerInput(items) {
                    detectHorizontalDragGestures(
                        onDragEnd = { picked = items.lastIndex },
                        onDragCancel = { picked = items.lastIndex },
                    ) { change, _ -> picked = nearest(change.position.x, size.width.toFloat(), LINE_PAD.toPx(), items.size) }
                },
        ) {
            val pad = LINE_PAD.toPx()

            fun x(index: Int) = if (items.size == 1) size.width / 2 else pad + index.toFloat() / items.lastIndex * (size.width - pad * 2)

            fun y(value: Double) = pad + (1 - (value - low) / span).toFloat() * (size.height - pad * 2)
            block.goal?.let {
                drawLine(muted, Offset(0f, y(it.value)), Offset(size.width, y(it.value)), 1.dp.toPx(), pathEffect = dash(4.dp.toPx()))
            }
            drawLine(hairline, Offset(x(picked), 0f), Offset(x(picked), size.height), 1.dp.toPx())
            val path = Path()
            items.forEachIndexed { index, item ->
                if (index == 0) path.moveTo(x(index), y(item.value)) else path.lineTo(x(index), y(item.value))
            }
            drawPath(path, line, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            val center = Offset(x(picked), y(items[picked].value))
            drawCircle(background, 7.dp.toPx(), center)
            drawCircle(line, 5.dp.toPx(), center)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            PlotLabel(items.first().label)
            if (items.size > 1) PlotLabel(items.last().label)
        }
        block.goal?.let { GoalText(it) }
    }
}
