package app.braid.mobile.ui.documents

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.core.designsystem.kindColor
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.WORKOUT_ROUTE_HEIGHT
import app.braid.mobile.domain.artifact.WORKOUT_ROUTE_WIDTH
import app.braid.mobile.domain.artifact.WorkoutEffect
import app.braid.mobile.domain.artifact.WorkoutFigure
import app.braid.mobile.domain.artifact.WorkoutFormRow
import app.braid.mobile.domain.artifact.WorkoutRoute
import app.braid.mobile.domain.artifact.WorkoutSessionData
import app.braid.mobile.domain.artifact.WorkoutSignal
import app.braid.mobile.domain.artifact.WorkoutSplitRow
import app.braid.mobile.domain.artifact.WorkoutStat
import app.braid.mobile.domain.artifact.WorkoutZone
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.workoutViewOf
import kotlin.math.roundToInt

/*
 * O treino do relógio no detalhe do artefato e no da tarefa (`WorkoutSession.tsx` e `workout-session.module.css` do web):
 * a data e o horário, o número principal, até três métricas e as seções que o relógio informou. Caminhada ou corrida,
 * esteira e treino livre usam a mesma tela; o que muda é o dado. O matiz do tipo pinta só o trajeto e a barra dos
 * trechos.
 */

private const val NONE = "—"

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WorkoutSessionContent(
    type: ArtifactType,
    data: WorkoutSessionData,
    modifier: Modifier = Modifier,
) {
    val view = remember(type, data) { workoutViewOf(type, data) }
    val sport = artifactTypeHue(type.code)?.let { kindColor(it) } ?: MaterialTheme.colorScheme.onBackground
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(26.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(
                view.title,
                modifier = Modifier.semantics { heading() },
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
            )
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(12.dp),
                itemVerticalAlignment = Alignment.Bottom,
            ) {
                Headline(view.headline)
                view.side?.let { SideFigure(it) }
            }
            if (view.stats.isNotEmpty()) Stats(view.stats)
        }
        view.route?.let { route -> Section("Trajeto") { RouteDrawing(route, sport) } }
        if (view.splits.isNotEmpty()) Section("Parciais") { Splits(view.splits, sport) }
        if (view.form.isNotEmpty()) Section("Forma da corrida") { Form(view.form) }
        if (view.zones.isNotEmpty()) {
            Section("Zonas de FC") { Zones(view.zones, tall = type == ArtifactType.FreeTraining) }
        }
        if (view.signals.isNotEmpty()) Section("Sinais do treino") { Signals(view.signals) }
        view.effect?.let { effect -> Section("Efeito do treino") { Effect(effect) } }
    }
}

@Composable
private fun Section(
    title: String,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RuledHeading(title)
        content()
    }
}

@Composable
private fun Label(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
}

@Composable
private fun Headline(figure: WorkoutFigure) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Label(figure.label)
        Text(
            text =
                buildAnnotatedString {
                    withStyle(
                        SpanStyle(
                            fontSize = 38.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.025).em,
                            fontFeatureSettings = "tnum",
                        ),
                    ) { append(figure.value) }
                    figure.unit?.let { withStyle(SpanStyle(fontSize = 13.sp, color = muted)) { append(" $it") } }
                },
            color = MaterialTheme.colorScheme.onBackground,
            lineHeight = 42.sp,
            maxLines = 1,
            softWrap = false,
        )
    }
}

@Composable
private fun SideFigure(figure: WorkoutFigure) {
    Column(
        Modifier.semantics(mergeDescendants = true) {},
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Label(figure.label)
        Mono(figure.value, size = 22f, weight = FontWeight.SemiBold, lineHeight = 26f)
    }
}

/** Um número em mono tabular, numa linha só. */
@Composable
private fun Mono(
    text: String,
    modifier: Modifier = Modifier,
    size: Float = 13.5f,
    color: Color = MaterialTheme.colorScheme.onBackground,
    weight: FontWeight = FontWeight.Medium,
    lineHeight: Float = 20f,
    textAlign: TextAlign? = null,
) {
    Text(
        text,
        modifier = modifier,
        color = color,
        fontFamily = BraidMonoFont,
        fontSize = size.sp,
        lineHeight = lineHeight.sp,
        fontWeight = weight,
        textAlign = textAlign,
        maxLines = 1,
        softWrap = false,
        style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
    )
}

/** Até três métricas num cartão, em colunas iguais separadas por um fio. */
@Composable
private fun Stats(stats: List<WorkoutStat>) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(MaterialTheme.colorScheme.surface, shape)
            .border(1.dp, hairlineColor(), shape),
    ) {
        stats.forEachIndexed { index, stat ->
            if (index > 0) VerticalDivider(color = hairlineColor())
            Column(
                Modifier
                    .weight(1f)
                    .semantics(mergeDescendants = true) {}
                    .padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                // Com a letra grande o número encolhe até caber: quebrado no meio ("13:5" e "1") ele se lê errado.
                BasicText(
                    stat.value,
                    style =
                        LocalTextStyle.current.copy(
                            color = MaterialTheme.colorScheme.onBackground,
                            lineHeight = 28.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.02).em,
                            fontFeatureSettings = "tnum",
                        ),
                    maxLines = 1,
                    softWrap = false,
                    autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 22.sp),
                )
                Text(stat.label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp)
            }
        }
    }
}

private const val ROUTE_MAX_HEIGHT = 260
private const val ROUTE_LINE_WIDTH = 3f
private const val ROUTE_DOT_RADIUS = 5f
private const val ROUTE_START_STROKE = 2.5f

/** O trajeto sem mapa: a linha na cor do tipo, a largada vazada e a chegada cheia, nas unidades da caixa do web. */
@Composable
private fun RouteDrawing(
    route: WorkoutRoute,
    sport: Color,
) {
    val shape = RoundedCornerShape(12.dp)
    val card = MaterialTheme.colorScheme.surface
    val ink = MaterialTheme.colorScheme.onBackground
    val path = remember(route.path) { PathParser().parsePathString(route.path).toPath() }
    val boxWidth = WORKOUT_ROUTE_WIDTH.toFloat()
    val boxHeight = WORKOUT_ROUTE_HEIGHT.toFloat()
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
                .heightIn(max = ROUTE_MAX_HEIGHT.dp)
                .aspectRatio(boxWidth / boxHeight)
                .semantics { contentDescription = "Trajeto do GPS, da largada à chegada" },
        ) {
            val factor = minOf(size.width / boxWidth, size.height / boxHeight)
            translate((size.width - boxWidth * factor) / 2, (size.height - boxHeight * factor) / 2) {
                scale(factor, factor, pivot = Offset.Zero) {
                    drawPath(path, sport, style = Stroke(ROUTE_LINE_WIDTH, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    val start = Offset(route.start.x.toFloat(), route.start.y.toFloat())
                    drawCircle(card, ROUTE_DOT_RADIUS, start)
                    drawCircle(ink, ROUTE_DOT_RADIUS, start, style = Stroke(ROUTE_START_STROKE))
                    drawCircle(ink, ROUTE_DOT_RADIUS, Offset(route.end.x.toFloat(), route.end.y.toFloat()))
                }
            }
        }
    }
}

private const val PARTIAL_ALPHA = 0.45f

/**
 * "Parciais": o trecho, a barra de velocidade e os números. As colunas de número têm a largura do maior texto de cada
 * uma, e a barra fica com o que sobra, como a tabela do web.
 */
@Composable
private fun Splits(
    rows: List<WorkoutSplitRow>,
    sport: Color,
) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val faint = documentTokens().faint
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onBackground
    val base = LocalTextStyle.current
    val cell = base.copy(fontFamily = BraidMonoFont, fontSize = 12.5.sp, lineHeight = 16.sp, fontFeatureSettings = "tnum")
    val header = base.copy(fontSize = 11.sp, lineHeight = 16.sp, color = faint)
    val paceStyle = cell.copy(color = ink, fontWeight = FontWeight.Medium)

    fun widthOf(
        title: String,
        values: List<String>,
        style: TextStyle,
    ): Dp {
        val widest =
            maxOf(
                measurer.measure(title, header, maxLines = 1, softWrap = false).size.width,
                values.maxOf { measurer.measure(it, style, maxLines = 1, softWrap = false).size.width },
            )
        // Um pixel de folga: a conversão para dp não pode cortar o último caractere.
        return with(density) { (widest + 1).toDp() }
    }

    val labelWidth = widthOf("Trecho", rows.map { it.label }, cell)
    val paceWidth = widthOf("Ritmo", rows.map { it.pace }, paceStyle)
    val heartWidth = widthOf("FC", rows.map { it.heartRate ?: NONE }, cell)
    val caloriesWidth = widthOf("kcal", rows.map { it.calories ?: NONE }, cell)
    val cadenceWidth = widthOf("Cad.", rows.map { it.cadence ?: NONE }, cell)
    val headerHeight = max(22.dp, with(density) { 16.sp.toDp() })
    val rowHeight = max(36.dp, with(density) { 16.sp.toDp() })

    @Composable
    fun Cell(
        text: String,
        width: Dp,
        style: TextStyle,
        align: TextAlign = TextAlign.End,
    ) {
        Text(text, Modifier.width(width), style = style.copy(textAlign = align), maxLines = 1, softWrap = false)
    }

    // Com a letra grande as colunas não cabem: a tabela ganha a largura de que precisa e rola de lado.
    val needed = labelWidth + paceWidth + heartWidth + caloriesWidth + cadenceWidth + SPLIT_GAPS + SPLIT_BAR_MIN
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val tableWidth = max(maxWidth, needed)
        Column(Modifier.horizontalScroll(rememberScrollState()).width(tableWidth)) {
            Row(
                Modifier.fillMaxWidth().height(headerHeight).clearAndSetSemantics {},
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cell("Trecho", labelWidth, header, TextAlign.Start)
                Box(Modifier.weight(1f))
                Cell("Ritmo", paceWidth, header)
                Cell("FC", heartWidth, header)
                Cell("kcal", caloriesWidth, header)
                Cell("Cad.", cadenceWidth, header)
            }
            HorizontalDivider(color = hairlineColor())
            rows.forEach { row ->
                val spoken =
                    "${row.label}, ritmo ${row.pace}, FC ${row.heartRate ?: NONE}, kcal ${row.calories ?: NONE}, " +
                        "cadência, passos por minuto ${row.cadence ?: NONE}"
                Row(
                    Modifier.fillMaxWidth().height(rowHeight).clearAndSetSemantics { contentDescription = spoken },
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Cell(row.label, labelWidth, cell.copy(color = muted), TextAlign.Start)
                    Bar(
                        fraction = row.speed / PERCENT,
                        color = if (row.partial) sport.copy(alpha = PARTIAL_ALPHA) else sport,
                        modifier = Modifier.weight(1f),
                        height = 6.dp,
                        radius = 3.dp,
                        fillRadius = 3.dp,
                    )
                    Cell(row.pace, paceWidth, paceStyle)
                    Cell(row.heartRate ?: NONE, heartWidth, cell.copy(color = muted))
                    Cell(row.calories ?: NONE, caloriesWidth, cell.copy(color = muted))
                    Cell(row.cadence ?: NONE, cadenceWidth, cell.copy(color = muted))
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

private const val PERCENT = 100f

/** Os cinco vãos de 8 dp entre as seis colunas dos trechos, e o mínimo da barra. */
private val SPLIT_GAPS = 40.dp
private val SPLIT_BAR_MIN = 48.dp

/** Um trilho `--line` de cantos [radius] preenchido até [fraction]; o preenchimento tem os cantos [fillRadius]. */
@Composable
private fun Bar(
    fraction: Float,
    color: Color,
    modifier: Modifier,
    height: Dp,
    radius: Dp,
    fillRadius: Dp,
) {
    val track = MaterialTheme.colorScheme.outline
    Canvas(modifier.height(height).clip(RoundedCornerShape(radius))) {
        drawRect(track)
        if (fraction > 0f) {
            drawRoundRect(color, size = Size(size.width * fraction, size.height), cornerRadius = CornerRadius(fillRadius.toPx()))
        }
    }
}

/** "Forma da corrida": a média de cada medida marcada entre o mínimo e o máximo. */
@Composable
private fun Form(rows: List<WorkoutFormRow>) {
    val faint = documentTokens().faint
    val track = MaterialTheme.colorScheme.outline
    val ink = MaterialTheme.colorScheme.onBackground
    Column {
        HorizontalDivider(color = hairlineColor())
        rows.forEach { row ->
            Column(
                Modifier.fillMaxWidth().padding(vertical = 12.dp).semantics(mergeDescendants = true) {},
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        row.name,
                        Modifier.weight(1f).alignByBaseline(),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                    )
                    Mono(row.value, Modifier.alignByBaseline())
                }
                Canvas(Modifier.fillMaxWidth().padding(horizontal = 4.dp).height(4.dp)) {
                    drawRoundRect(track, cornerRadius = CornerRadius(2.dp.toPx()))
                    drawCircle(ink, radius = 4.dp.toPx(), center = Offset(size.width * row.position / PERCENT, size.height / 2))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Mono("mín ${row.min}", size = 11f, color = faint, weight = FontWeight.Normal, lineHeight = 16f)
                    Mono("máx ${row.max}", size = 11f, color = faint, weight = FontWeight.Normal, lineHeight = 16f)
                }
            }
            HorizontalDivider(color = hairlineColor())
        }
    }
}

/** A cor de cada zona, da mais leve à mais forte; o nome e o tempo vêm escritos, a cor nunca é a única pista. */
@Composable
private fun zoneColor(zone: Int): Color =
    when (zone) {
        1 -> documentTokens().faint
        2 -> braidTokens().routine
        3 -> braidTokens().brand
        4 -> braidTokens().warning
        5 -> MaterialTheme.colorScheme.error
        else -> documentTokens().sleep
    }

/** O menor peso de um trecho da barra das zonas, em parte do total: o `min-width: 2px` do web. */
private const val MIN_ZONE_SHARE = 0.006

@Composable
private fun Zones(
    zones: List<WorkoutZone>,
    tall: Boolean,
) {
    val height = if (tall) 12.dp else 5.dp
    val total = zones.sumOf { it.seconds }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth().height(height), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            zones.filter { it.seconds > 0 }.forEach { zone ->
                Box(
                    Modifier
                        .weight(maxOf(zone.seconds, total * MIN_ZONE_SHARE).toFloat())
                        .fillMaxHeight()
                        .background(zoneColor(zone.zone), RoundedCornerShape(2.dp)),
                )
            }
        }
        Column {
            HorizontalDivider(color = hairlineColor())
            zones.forEach { zone ->
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 34.dp).semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(8.dp).background(zoneColor(zone.zone), CircleShape))
                        Text(
                            zone.label,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 13.5.sp,
                            lineHeight = 20.sp,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Mono(zone.time ?: NONE, Modifier.alignByBaseline(), size = 13f)
                        Mono(
                            zone.percent.orEmpty(),
                            Modifier.alignByBaseline().widthIn(min = 44.dp),
                            size = 11.5f,
                            color = documentTokens().faint,
                            weight = FontWeight.Normal,
                            textAlign = TextAlign.End,
                        )
                    }
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

/** "Sinais do treino": o nome à esquerda; à direita, o complemento apagado e o valor. */
@Composable
private fun Signals(signals: List<WorkoutSignal>) {
    Column {
        HorizontalDivider(color = hairlineColor())
        signals.forEachIndexed { index, signal ->
            Fact(signal.name, signal.value, signal.aside)
            if (index < signals.lastIndex) HorizontalDivider(color = hairlineColor())
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Fact(
    name: String,
    value: String,
    aside: String? = null,
) {
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 42.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            aside?.let { Mono(it, size = 11.5f, color = documentTokens().faint, weight = FontWeight.Normal) }
            Mono(value)
        }
    }
}

private const val EFFECT_STEPS = 5

/** "Efeito do treino": cada efeito em cinco segmentos (de 0 a 5) e, havendo, a carga. */
@Composable
private fun Effect(effect: WorkoutEffect) {
    val density = LocalDensity.current
    // As colunas de 90 e 34 do web, que crescem com o tamanho da letra.
    val nameWidth = with(density) { 90.sp.toDp() }
    val valueWidth = with(density) { 34.sp.toDp() }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column {
            effect.rows.forEach { row ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 36.dp)
                        .clearAndSetSemantics { contentDescription = "${row.name}: ${row.value} de $EFFECT_STEPS" },
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        row.name,
                        Modifier.width(nameWidth),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                    )
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        repeat(EFFECT_STEPS) { step ->
                            val filled = (PERCENT * (row.amount - step).coerceIn(0.0, 1.0)).roundToInt()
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
                    Mono(row.value, Modifier.width(valueWidth), textAlign = TextAlign.End)
                }
            }
        }
        effect.load?.let { load ->
            Column {
                HorizontalDivider(color = hairlineColor())
                Fact("Carga do treino", load)
            }
        }
    }
}
