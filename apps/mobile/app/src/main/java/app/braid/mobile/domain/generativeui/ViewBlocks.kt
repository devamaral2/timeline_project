package app.braid.mobile.domain.generativeui

import app.braid.mobile.domain.artifact.PART_COLORS
import app.braid.mobile.domain.artifact.ViewAmount
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.domain.artifact.ViewColumn
import app.braid.mobile.domain.artifact.ViewGoal
import app.braid.mobile.domain.artifact.ViewMeasure
import app.braid.mobile.domain.artifact.ViewPart
import app.braid.mobile.domain.artifact.ViewStat
import app.braid.mobile.domain.artifact.ViewTableRow
import app.braid.mobile.domain.artifact.ViewTone
import kotlin.math.floor

/*
 * O que o agente desenha no chat, em blocos de artefato (ADR 0074), como o `view-blocks.ts` do web: um número, um gráfico
 * ou uma tabela na conversa e o mesmo desenho de um artefato aberto.
 */

private const val PERCENT = 100.0

/** O bloco de artefato de um componente; `null` no que um artefato não tem (texto, horários, caminhos, botões e campos). */
fun UiBlock.toViewBlock(): ViewBlock? =
    when (this) {
        is UiBlock.Stats -> items.ifEmpty { null }?.let { stats -> ViewBlock.Stats(stats.map(::viewStatOf)) }
        is UiBlock.Breakdown -> partsOf(this)
        is UiBlock.Meter ->
            ViewBlock.Progress(
                percent = (value / max * PERCENT).coerceIn(0.0, PERCENT),
                color = ViewColor.Brand,
                label = label,
                value = "${formatNumber(value)} de ${formatNumber(max, unit)}",
            )
        is UiBlock.Bars -> ViewBlock.Bars(measuresOf(points, unit), goal?.let { ViewGoal(it, formatNumber(it, unit)) })
        is UiBlock.Line -> ViewBlock.Line(measuresOf(points, unit), goal?.let { ViewGoal(it, formatNumber(it, unit)) })
        is UiBlock.Table ->
            columns.ifEmpty { null }?.let { labels ->
                ViewBlock.Table(labels.map { ViewColumn(it) }, rows.map { ViewTableRow(it) }, roomy = true)
            }
        is UiBlock.Section,
        is UiBlock.Paragraph,
        is UiBlock.Callout,
        is UiBlock.Schedule,
        is UiBlock.Options,
        is UiBlock.Buttons,
        is UiBlock.Link,
        is UiBlock.Form,
        -> null
    }

private fun viewStatOf(stat: UiStat) =
    ViewStat(
        value = stat.value,
        label = stat.label,
        hint = stat.hint.ifEmpty { null },
        tone =
            when (stat.tone) {
                UiTone.Neutral -> ViewTone.Neutral
                UiTone.Good -> ViewTone.Good
                UiTone.Warn -> ViewTone.Warn
                UiTone.Bad -> ViewTone.Bad
            },
    )

private fun partsOf(block: UiBlock.Breakdown): ViewBlock? {
    val slices = block.slices.filter { it.value > 0 }
    val total = slices.sumOf { it.value }
    if (total == 0.0) return null
    return ViewBlock.Parts(
        slices.mapIndexed { index, slice ->
            ViewPart(
                label = slice.label,
                weight = slice.value,
                color = PART_COLORS.getOrElse(index) { ViewColor.Faint },
                amount = listOf(ViewAmount(formatNumber(slice.value, block.unit))),
                // O `Math.round` do JavaScript: a metade sobe.
                share = "${floor(slice.value / total * PERCENT + 0.5).toInt()}%",
            )
        },
    )
}

private fun measuresOf(
    points: List<UiPoint>,
    unit: String,
) = points.map { ViewMeasure(it.label, it.value, formatNumber(it.value, unit)) }
