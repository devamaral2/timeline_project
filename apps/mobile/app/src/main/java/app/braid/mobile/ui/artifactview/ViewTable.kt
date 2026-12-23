package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.domain.artifact.ViewColumn
import app.braid.mobile.domain.artifact.ViewTableRow

private const val NONE = "—"
private const val FADED_ALPHA = 0.45f
private val COLUMN_GAP = 8.dp

/** Nos tipos da pessoa e no chat (`roomy`): com 8 dp, dois números se leem como um. */
private val ROOMY_GAP = 16.dp

/** O mínimo da coluna que fica com o que sobra: a barra ou, sem barras, o nome. */
private val BAR_MIN = 48.dp
private val NAME_MIN = 96.dp

/** O nome abreviado da coluna em minúscula na frase falada, sem mexer numa sigla ("FC"). */
private fun spokenName(column: ViewColumn): String {
    val name = column.hint ?: column.label
    val acronym = name.length > 1 && name[1].isUpperCase()
    return if (acronym) name else name.replaceFirstChar { it.lowercase() }
}

/** A linha como uma frase: "km 1, ritmo 16:40, FC 111, kcal 80, cadência, passos por minuto 103". */
private fun spokenRow(
    columns: List<ViewColumn>,
    row: ViewTableRow,
): String =
    columns
        .mapIndexed { index, column ->
            val cell = row.cells.getOrNull(index) ?: NONE
            if (index == 0) cell else "${spokenName(column)} $cell"
        }.joinToString(", ")

/**
 * A tabela: a primeira coluna é o nome da linha. Com barras (os trechos do treino), a barra fica depois dela com o que
 * sobra; sem barras, é o nome que ocupa o que sobra e quebra a linha. As colunas de número têm a largura do maior texto
 * de cada uma e, sem caber, a tabela rola de lado.
 */
@Composable
internal fun TableView(block: ViewBlock.Table) {
    if (block.columns.isEmpty()) return
    val bars = block.rows.any { it.bar != null }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onBackground
    val base = LocalTextStyle.current
    val cell = base.copy(color = muted, fontFamily = BraidMonoFont, fontSize = 12.5.sp, lineHeight = 16.sp, fontFeatureSettings = "tnum")
    val header = base.copy(color = documentTokens().faint, fontSize = 11.sp, lineHeight = 16.sp)
    val name = if (bars) cell else base.copy(color = ink, fontSize = 13.sp, lineHeight = 20.sp)

    fun styleOf(index: Int): TextStyle =
        when {
            index == 0 -> name
            block.columns[index].strong -> cell.copy(color = ink, fontWeight = FontWeight.Medium)
            else -> cell
        }

    fun widthOf(index: Int): Dp {
        val style = styleOf(index)
        val widest =
            maxOf(
                measurer.measure(block.columns[index].label, header, maxLines = 1, softWrap = false).size.width,
                block.rows.maxOfOrNull {
                    measurer.measure(it.cells.getOrNull(index) ?: NONE, style, maxLines = 1, softWrap = false).size.width
                } ?: 0,
            )
        // Um pixel de folga: a conversão para dp não pode cortar o último caractere.
        return with(density) { (widest + 1).toDp() }
    }

    val widths = block.columns.indices.map { if (it == 0 && !bars) NAME_MIN else widthOf(it) }
    val gap = if (block.roomy) ROOMY_GAP else COLUMN_GAP
    val gaps = gap * (block.columns.size - if (bars) 0 else 1)
    val needed = widths.fold(gaps + if (bars) BAR_MIN else 0.dp) { sum, width -> sum + width }
    val headerHeight = max(22.dp, with(density) { 16.sp.toDp() })
    val rowHeight = max(36.dp, with(density) { 16.sp.toDp() })
    val barColor = viewColor(ViewColor.Type)

    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val tableWidth = max(maxWidth, needed)
        // Sem barras, o que sobra é do nome; com elas, da barra.
        val flexible = tableWidth - needed + if (bars) BAR_MIN else NAME_MIN

        @Composable
        fun Cells(
            texts: List<String>,
            style: (Int) -> TextStyle,
            bar: (@Composable () -> Unit)?,
        ) {
            texts.forEachIndexed { index, text ->
                val wraps = index == 0 && !bars
                Text(
                    text,
                    Modifier.width(if (wraps) flexible else widths[index]),
                    style = style(index).copy(textAlign = if (index == 0) TextAlign.Start else TextAlign.End),
                    maxLines = if (wraps) Int.MAX_VALUE else 1,
                    softWrap = wraps,
                )
                if (index == 0) bar?.invoke()
            }
        }

        Column(Modifier.horizontalScroll(rememberScrollState()).width(tableWidth)) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = headerHeight).clearAndSetSemantics {},
                horizontalArrangement = Arrangement.spacedBy(gap),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cells(block.columns.map { it.label }, { header }, if (bars) ({ Box(Modifier.width(flexible)) }) else null)
            }
            HorizontalDivider(color = hairlineColor())
            block.rows.forEach { row ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = rowHeight)
                        .padding(vertical = if (bars) 0.dp else 8.dp)
                        .clearAndSetSemantics { contentDescription = spokenRow(block.columns, row) },
                    horizontalArrangement = Arrangement.spacedBy(gap),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Cells(
                        block.columns.indices.map { row.cells.getOrNull(it) ?: NONE },
                        ::styleOf,
                        if (bars) {
                            {
                                Bar(
                                    fraction = ((row.bar ?: 0.0) / PERCENT).toFloat().coerceIn(0f, 1f),
                                    color = if (row.faded) barColor.copy(alpha = FADED_ALPHA) else barColor,
                                    modifier = Modifier.width(flexible),
                                    height = 6.dp,
                                    radius = 3.dp,
                                    fillRadius = 3.dp,
                                )
                            }
                        } else {
                            null
                        },
                    )
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}
