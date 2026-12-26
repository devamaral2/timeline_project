package app.braid.mobile.domain.generativeui

import app.braid.mobile.domain.markdown.isRemoteUrl
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

/*
 * A tela gerada já lida: cada componente do vocabulário vira um bloco com os valores do jeito que o desenho espera. As
 * tolerâncias são as do web (`components/generative-ui/values.ts`): um tipo trocado vira texto, número ou some.
 */

enum class UiTone { Neutral, Good, Warn, Bad }

/** O tipo que dá cor ao horário; a tarefa comum (`common`) e o tipo ausente ficam neutros. */
enum class UiScheduleKind { Routine, Meal, Training, Sleep }

data class UiPoint(
    val label: String,
    val value: Double,
)

data class UiStat(
    val label: String,
    val value: String,
    val hint: String,
    val tone: UiTone,
)

data class UiScheduleItem(
    val time: String,
    val title: String,
    val kind: UiScheduleKind?,
    val detail: String,
)

data class UiOption(
    val title: String,
    val detail: String,
    val points: List<String>,
    val send: String,
)

data class UiButton(
    val label: String,
    val send: String,
    val primary: Boolean,
)

sealed interface UiBlock {
    data class Section(
        val title: String,
        val blocks: List<UiBlock>,
    ) : UiBlock

    data class Paragraph(
        val text: String,
    ) : UiBlock

    data class Callout(
        val text: String,
        val tone: UiTone,
    ) : UiBlock

    data class Stats(
        val items: List<UiStat>,
    ) : UiBlock

    data class Bars(
        val points: List<UiPoint>,
        val unit: String,
        val goal: Double?,
    ) : UiBlock

    data class Line(
        val points: List<UiPoint>,
        val unit: String,
        val goal: Double?,
    ) : UiBlock

    data class Breakdown(
        val slices: List<UiPoint>,
        val unit: String,
    ) : UiBlock

    data class Meter(
        val label: String,
        val value: Double,
        val max: Double,
        val unit: String,
    ) : UiBlock

    data class Schedule(
        val items: List<UiScheduleItem>,
    ) : UiBlock

    data class Table(
        val columns: List<String>,
        val rows: List<List<String>>,
    ) : UiBlock

    data class Options(
        val options: List<UiOption>,
    ) : UiBlock

    data class Buttons(
        val buttons: List<UiButton>,
    ) : UiBlock

    /** [url] é `null` quando o endereço não é http(s): fica só o texto. */
    data class Link(
        val label: String,
        val url: String?,
    ) : UiBlock

    data class Form(
        val intent: String,
        val fields: List<UiField>,
        val submit: String,
    ) : UiBlock
}

/** Os blocos da tela, de cima para baixo; `null` quando o programa não se lê. */
fun readScreen(program: String): List<UiBlock>? = parseProgram(program)?.let { blocksOf(it.arg(0)) }

private fun blocksOf(value: UiValue): List<UiBlock> = nodes(value).mapNotNull(::blockOf)

private fun blockOf(node: UiValue.Node): UiBlock? =
    when (node.name) {
        "Section" -> UiBlock.Section(node.arg(0).text(), blocksOf(node.arg(1)))
        "Text" -> UiBlock.Paragraph(node.arg(0).text())
        "Note" -> UiBlock.Callout(node.arg(0).text(), node.arg(1).tone())
        "Stats" -> UiBlock.Stats(nodes(node.arg(0), "Stat").map(::statOf))
        "BarChart" -> pointsOf(node).ifEmpty { null }?.let { UiBlock.Bars(it, node.arg(2).text(), node.arg(3).number()) }
        "LineChart" -> pointsOf(node).ifEmpty { null }?.let { UiBlock.Line(it, node.arg(2).text(), node.arg(3).number()) }
        "Breakdown" -> breakdownOf(node)
        "Meter" -> meterOf(node)
        "Schedule" -> UiBlock.Schedule(nodes(node.arg(0), "ScheduleItem").map(::scheduleItemOf))
        "Table" -> UiBlock.Table(node.arg(0).items().map { it.cell() }, node.arg(1).items().map { row -> row.items().map { it.cell() } })
        "Options" -> UiBlock.Options(nodes(node.arg(0), "Option").map(::optionOf))
        "Buttons" -> UiBlock.Buttons(nodes(node.arg(0), "Button").map(::buttonOf))
        "Link" -> linkOf(node)
        "Form" -> UiBlock.Form(node.arg(0).text(), fieldsOf(node.arg(1)), node.arg(2).text().ifEmpty { "Enviar" })
        else -> null
    }

private fun statOf(node: UiValue.Node) = UiStat(node.arg(0).text(), node.arg(1).cell(), node.arg(2).text(), node.arg(3).tone())

private fun scheduleItemOf(node: UiValue.Node) =
    UiScheduleItem(
        time = node.arg(0).text(),
        title = node.arg(1).text(),
        kind = UiScheduleKind.entries.firstOrNull { it.name.lowercase() == node.arg(2).text() },
        detail = node.arg(3).text(),
    )

private fun optionOf(node: UiValue.Node): UiOption {
    val title = node.arg(0).text()
    return UiOption(title, node.arg(1).text(), node.arg(2).items().map { it.text() }, node.arg(3).text().ifEmpty { title })
}

private fun buttonOf(node: UiValue.Node): UiButton {
    val label = node.arg(0).text()
    return UiButton(label, node.arg(1).text().ifEmpty { label }, node.arg(2).text() == "primary")
}

private fun linkOf(node: UiValue.Node): UiBlock.Link {
    val url = node.arg(1).text().takeIf(::isRemoteUrl)
    return UiBlock.Link(node.arg(0).text().ifEmpty { url.orEmpty() }, url)
}

private fun meterOf(node: UiValue.Node): UiBlock.Meter? {
    val value = node.arg(1).number() ?: return null
    val max = node.arg(2).number()?.takeIf { it > 0 } ?: return null
    return UiBlock.Meter(node.arg(0).text(), value, max, node.arg(3).text())
}

private fun breakdownOf(node: UiValue.Node): UiBlock.Breakdown? {
    val slices =
        nodes(node.arg(0), "Slice").mapNotNull { slice ->
            slice
                .arg(1)
                .number()
                ?.takeIf { it >= 0 }
                ?.let { UiPoint(slice.arg(0).text(), it) }
        }
    return if (slices.sumOf { it.value } == 0.0) null else UiBlock.Breakdown(slices, node.arg(1).text())
}

/** Os pares de um gráfico: só entra o rótulo que tem um número. */
private fun pointsOf(node: UiValue.Node): List<UiPoint> {
    val values = node.arg(1).items()
    return node.arg(0).items().mapIndexedNotNull { index, label ->
        values.getOrNull(index)?.number()?.let { UiPoint(label.text(), it) }
    }
}

internal fun nodes(
    value: UiValue,
    name: String? = null,
): List<UiValue.Node> = value.items().filterIsInstance<UiValue.Node>().filter { name == null || it.name == name }

internal fun UiValue.items(): List<UiValue> = (this as? UiValue.Items)?.values.orEmpty()

internal fun UiValue.text(): String =
    when (this) {
        is UiValue.Str -> text
        is UiValue.Num -> plainNumber(value)
        is UiValue.Flag -> value.toString()
        else -> ""
    }

private val numeric = Regex("^\\s*[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?\\s*$")

/** O número escrito em [text], com ponto decimal, ou `null`. */
internal fun numberIn(text: String): Double? = if (numeric.matches(text)) text.trim().toDoubleOrNull()?.takeIf { it.isFinite() } else null

internal fun UiValue.number(): Double? =
    when (this) {
        is UiValue.Num -> value.takeIf { it.isFinite() }
        is UiValue.Str -> numberIn(text)
        else -> null
    }

/** Um número solto numa célula sai em pt-BR; um texto sai como veio. */
private fun UiValue.cell(): String = if (this is UiValue.Num) formatNumber(value) else text()

private fun UiValue.tone(): UiTone =
    when (text()) {
        "good" -> UiTone.Good
        "warn" -> UiTone.Warn
        "bad" -> UiTone.Bad
        else -> UiTone.Neutral
    }

/** O número como o JavaScript o escreve: sem casas quando é inteiro. */
internal fun plainNumber(value: Double): String =
    if (value ==
        0.0
    ) {
        "0"
    } else {
        BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
    }

private val brazilianSymbols = DecimalFormatSymbols(Locale.forLanguageTag("pt-BR"))
private const val MAX_DECIMALS = 2

/** pt-BR com até duas casas, a metade para longe do zero, seguido da unidade: o `formatNumber` do web. */
fun formatNumber(
    value: Double,
    unit: String = "",
): String {
    val rounded = BigDecimal(value.toString()).setScale(MAX_DECIMALS, RoundingMode.HALF_UP)
    val number = DecimalFormat("#,##0.##", brazilianSymbols).format(rounded)
    return if (unit.isEmpty()) number else "$number $unit"
}
