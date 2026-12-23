package app.braid.mobile.data.artifacts

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.artifact.ArtifactView
import app.braid.mobile.domain.artifact.ViewAmount
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.domain.artifact.ViewColumn
import app.braid.mobile.domain.artifact.ViewFact
import app.braid.mobile.domain.artifact.ViewFigure
import app.braid.mobile.domain.artifact.ViewGoal
import app.braid.mobile.domain.artifact.ViewMeasure
import app.braid.mobile.domain.artifact.ViewPair
import app.braid.mobile.domain.artifact.ViewPart
import app.braid.mobile.domain.artifact.ViewPartsBar
import app.braid.mobile.domain.artifact.ViewPoint
import app.braid.mobile.domain.artifact.ViewRange
import app.braid.mobile.domain.artifact.ViewRow
import app.braid.mobile.domain.artifact.ViewRowGroup
import app.braid.mobile.domain.artifact.ViewScaleItem
import app.braid.mobile.domain.artifact.ViewSectionStyle
import app.braid.mobile.domain.artifact.ViewStat
import app.braid.mobile.domain.artifact.ViewStatusTone
import app.braid.mobile.domain.artifact.ViewTableRow
import app.braid.mobile.domain.artifact.ViewTextStyle
import app.braid.mobile.domain.artifact.ViewTone
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull

/*
 * A leitura do `view` (`artifactViewSchema`). Nada aqui falha a resposta: um bloco de um tipo novo, ou de uma forma que o
 * app não lê, vira [ViewBlock.Unknown] com o `say` dele; nome de cor, tom ou estilo que o app não conhece cai no padrão.
 */

/** A tela da resposta; `null` quando o que veio não é uma tela. */
fun decodeArtifactView(element: JsonElement?): ArtifactView? {
    val view = element as? JsonObject ?: return null
    val blocks = view["blocks"] as? JsonArray ?: return null
    return ArtifactView(
        blocks = blocks.map(::decodeViewBlock),
        hue = (view["hue"] as? JsonPrimitive)?.doubleOrNull,
        loose = view.string("spacing") == "loose",
    )
}

private fun JsonObject.string(key: String): String? = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun decodeViewBlock(element: JsonElement): ViewBlock {
    val block = element as? JsonObject ?: return ViewBlock.Unknown(null)
    // Um campo que falta ou de outro tipo derruba só este bloco.
    return runCatching { knownBlock(block) }.getOrNull() ?: ViewBlock.Unknown(block.string("say"))
}

private inline fun <reified T> JsonObject.decode(): T = BraidJson.decodeFromJsonElement<T>(this)

private fun knownBlock(block: JsonObject): ViewBlock? =
    when (block.string("type")) {
        "title" -> block.decode<TitleDto>().let { ViewBlock.Title(it.text, large = it.size == "lg") }
        "figures" ->
            block.decode<FiguresDto>().let {
                ViewBlock.Figures(it.main.toDomain(), it.side?.toDomain(), large = it.size == "lg")
            }
        "progress" ->
            block.decode<ProgressDto>().let {
                ViewBlock.Progress(it.percent, ViewColor.fromCode(it.color), it.label, it.value, it.say)
            }
        "stats" ->
            block.decode<StatsDto>().let { dto ->
                ViewBlock.Stats(dto.items.map { ViewStat(it.value, it.label, it.hint, toneOf(it.tone)) })
            }
        "parts" -> block.decode<PartsDto>().toDomain()
        "facts" ->
            block.decode<FactsDto>().let { dto ->
                ViewBlock.Facts(dto.items.map { ViewFact(it.label, it.value, it.aside, it.asideFirst, it.pill) }, dto.dense)
            }
        "rows" -> block.decode<RowsDto>().toDomain()
        "pairs" -> block.decode<PairsDto>().let { dto -> ViewBlock.Pairs(dto.items.map { ViewPair(it.label, it.value) }) }
        "steps" -> ViewBlock.Steps(block.decode<StepsDto>().items)
        "table" -> block.decode<TableDto>().toDomain()
        "ranges" ->
            block.decode<RangesDto>().let { dto ->
                ViewBlock.Ranges(dto.items.map { ViewRange(it.label, it.value, it.min, it.max, it.position) })
            }
        "scale" ->
            block.decode<ScaleDto>().let { dto ->
                ViewBlock.Scale(dto.max, dto.items.map { ViewScaleItem(it.label, it.value, it.amount) })
            }
        "route" ->
            block.decode<RouteDto>().let { dto ->
                ViewBlock.Route(dto.width, dto.height, dto.points.map { (x, y) -> ViewPoint(x, y) }, dto.say)
            }
        "bars" -> block.decode<PlotDto>().let { ViewBlock.Bars(it.measures(), it.goalMark()) }
        "line" -> block.decode<PlotDto>().let { ViewBlock.Line(it.measures(), it.goalMark()) }
        "text" -> block.decode<TextDto>().let { ViewBlock.Text(it.text, textStyleOf(it.style)) }
        "status" -> block.decode<StatusDto>().let { ViewBlock.Status(it.text, statusToneOf(it.tone)) }
        "section" ->
            block.decode<SectionDto>().let {
                ViewBlock.Section(it.title, it.children.map(::decodeViewBlock), sectionStyleOf(it.style), it.count, it.badge)
            }
        "group" -> block.decode<GroupDto>().let { ViewBlock.Group(it.children.map(::decodeViewBlock), it.label) }
        else -> null
    }

private fun toneOf(code: String?): ViewTone =
    when (code) {
        "good" -> ViewTone.Good
        "warn" -> ViewTone.Warn
        "bad" -> ViewTone.Bad
        else -> ViewTone.Neutral
    }

private fun textStyleOf(code: String): ViewTextStyle =
    when (code) {
        "foot" -> ViewTextStyle.Foot
        "meta" -> ViewTextStyle.Meta
        else -> ViewTextStyle.Body
    }

private fun statusToneOf(code: String): ViewStatusTone =
    when (code) {
        "pending" -> ViewStatusTone.Pending
        "error" -> ViewStatusTone.Error
        else -> ViewStatusTone.Info
    }

private fun sectionStyleOf(code: String): ViewSectionStyle =
    when (code) {
        "list" -> ViewSectionStyle.List
        "head" -> ViewSectionStyle.Head
        "sub" -> ViewSectionStyle.Sub
        else -> ViewSectionStyle.Rule
    }

@Serializable
private data class TitleDto(
    val text: String,
    val size: String,
)

@Serializable
private data class AmountDto(
    val value: String,
    val unit: String? = null,
)

private fun List<AmountDto>.toAmounts() = map { ViewAmount(it.value, it.unit) }

@Serializable
private data class FigureDto(
    val label: String,
    val amount: List<AmountDto>,
    val say: String? = null,
) {
    fun toDomain() = ViewFigure(label, amount.toAmounts(), say)
}

@Serializable
private data class FiguresDto(
    val size: String,
    val main: FigureDto,
    val side: FigureDto? = null,
)

@Serializable
private data class ProgressDto(
    val percent: Double,
    val color: String,
    val label: String? = null,
    val value: String? = null,
    val say: String? = null,
)

@Serializable
private data class StatDto(
    val value: String,
    val label: String,
    val hint: String? = null,
    val tone: String? = null,
)

@Serializable
private data class StatsDto(
    val items: List<StatDto>,
)

@Serializable
private data class PartDto(
    val label: String,
    val weight: Double,
    val color: String,
    val amount: List<AmountDto>,
    val share: String? = null,
    val pill: String? = null,
    val say: String? = null,
)

@Serializable
private data class PartsDto(
    val layout: String,
    val bar: String,
    val dense: Boolean = false,
    val items: List<PartDto>,
    val say: String? = null,
) {
    fun toDomain() =
        ViewBlock.Parts(
            items =
                items.map {
                    ViewPart(
                        it.label,
                        it.weight,
                        ViewColor.fromCode(it.color),
                        it.amount.toAmounts(),
                        it.share,
                        it.pill,
                        it.say,
                    )
                },
            columns = layout == "columns",
            bar =
                when (bar) {
                    "thick" -> ViewPartsBar.Thick
                    "none" -> ViewPartsBar.None
                    else -> ViewPartsBar.Thin
                },
            dense = dense,
            say = say,
        )
}

@Serializable
private data class FactDto(
    val label: String,
    val value: String,
    val aside: String? = null,
    val asideFirst: Boolean = false,
    val pill: String? = null,
)

@Serializable
private data class FactsDto(
    val dense: Boolean = false,
    val items: List<FactDto>,
)

@Serializable
private data class RowGroupDto(
    val title: String,
    @SerialName("note") val caption: String,
    val chips: List<String>,
)

@Serializable
private data class RowDto(
    val title: String,
    @SerialName("note") val caption: String? = null,
    val amount: List<AmountDto> = emptyList(),
    val amountSay: String? = null,
    val detail: List<RowGroupDto> = emptyList(),
)

@Serializable
private data class RowsDto(
    val size: String,
    val items: List<RowDto>,
) {
    fun toDomain() =
        ViewBlock.Rows(
            items =
                items.map { row ->
                    ViewRow(
                        row.title,
                        row.caption,
                        row.amount.toAmounts(),
                        row.amountSay,
                        row.detail.map { ViewRowGroup(it.title, it.caption, it.chips) },
                    )
                },
            large = size == "lg",
        )
}

@Serializable
private data class PairDto(
    val label: String,
    val value: String,
)

@Serializable
private data class PairsDto(
    val items: List<PairDto>,
)

@Serializable
private data class StepsDto(
    val items: List<String>,
)

@Serializable
private data class ColumnDto(
    val label: String,
    val hint: String? = null,
    val strong: Boolean = false,
)

@Serializable
private data class TableRowDto(
    val cells: List<String?>,
    val bar: Double? = null,
    val faded: Boolean = false,
)

@Serializable
private data class TableDto(
    val columns: List<ColumnDto>,
    val rows: List<TableRowDto>,
    val roomy: Boolean = false,
) {
    fun toDomain() =
        ViewBlock.Table(
            columns.map { ViewColumn(it.label, it.hint, it.strong) },
            rows.map { ViewTableRow(it.cells, it.bar, it.faded) },
            roomy,
        )
}

@Serializable
private data class RangeDto(
    val label: String,
    val value: String,
    val min: String,
    val max: String,
    val position: Double,
)

@Serializable
private data class RangesDto(
    val items: List<RangeDto>,
)

@Serializable
private data class ScaleItemDto(
    val label: String,
    val value: String,
    val amount: Double,
)

@Serializable
private data class ScaleDto(
    val max: Int,
    val items: List<ScaleItemDto>,
)

@Serializable
private data class RouteDto(
    val width: Double,
    val height: Double,
    val points: List<List<Double>>,
    val say: String? = null,
)

@Serializable
private data class MeasureDto(
    val label: String,
    val value: Double,
    val text: String,
)

@Serializable
private data class GoalDto(
    val value: Double,
    val text: String,
)

@Serializable
private data class PlotDto(
    val items: List<MeasureDto>,
    val goal: GoalDto? = null,
) {
    fun measures() = items.map { ViewMeasure(it.label, it.value, it.text) }

    fun goalMark() = goal?.let { ViewGoal(it.value, it.text) }
}

@Serializable
private data class TextDto(
    val text: String,
    val style: String,
)

@Serializable
private data class StatusDto(
    val text: String,
    val tone: String,
)

@Serializable
private data class SectionDto(
    val style: String,
    val title: String,
    val count: Int? = null,
    val badge: String? = null,
    val children: List<JsonElement>,
)

@Serializable
private data class GroupDto(
    val label: String? = null,
    val children: List<JsonElement>,
)
