package app.braid.mobile.domain.artifact

/*
 * A tela de um artefato (ADR 0074), o `ArtifactView` de `packages/contracts/src/artifacts/artifact-view.ts`: o servidor
 * monta os blocos, com os textos já formatados, e o app só traduz cada um no desenho nativo (`ui/artifactview`). As telas
 * geradas do chat montam os mesmos blocos.
 */

/** [hue] é o matiz (oklch) da cor `type`; sem ele, a cor da marca. [loose] dá um respiro maior entre os blocos. */
data class ArtifactView(
    val blocks: List<ViewBlock>,
    val hue: Double? = null,
    val loose: Boolean = false,
)

/** Os nomes de cor que o app traduz no tema; a cor que ele não conhece sai apagada. */
enum class ViewColor(
    val code: String,
) {
    Type("type"),
    Brand("brand"),
    Sleep("sleep"),
    Routine("routine"),
    Warning("warning"),
    Danger("danger"),
    Faint("faint"),
    Ink("ink"),
    MacroProtein("macro-protein"),
    MacroCarbs("macro-carbs"),
    MacroFat("macro-fat"),
    ;

    companion object {
        fun fromCode(code: String): ViewColor = entries.firstOrNull { it.code == code } ?: Faint
    }
}

/** As cores das partes no chat, em ordem (`partColorsOf(BRAND_HUE)` de `view/custom-view.ts`); da sexta em diante, apagadas. */
val PART_COLORS = listOf(ViewColor.Type, ViewColor.Routine, ViewColor.Warning, ViewColor.Sleep, ViewColor.MacroFat)

enum class ViewTone { Neutral, Good, Warn, Bad }

/** O número e a unidade miúda; "4 h 23 min" são duas partes. */
data class ViewAmount(
    val value: String,
    val unit: String? = null,
)

data class ViewFigure(
    val label: String,
    val amount: List<ViewAmount>,
    /** A frase de quem ouve a tela. */
    val say: String? = null,
)

data class ViewStat(
    val value: String,
    val label: String,
    val hint: String? = null,
    val tone: ViewTone = ViewTone.Neutral,
)

data class ViewPart(
    val label: String,
    val weight: Double,
    val color: ViewColor,
    val amount: List<ViewAmount>,
    val share: String? = null,
    val pill: String? = null,
    val say: String? = null,
)

/** A barra proporcional das partes. */
enum class ViewPartsBar { Thin, Thick, None }

data class ViewFact(
    val label: String,
    val value: String,
    val aside: String? = null,
    /** O complemento vem antes do valor; sem isso, depois dele. */
    val asideFirst: Boolean = false,
    val pill: String? = null,
)

/** Um grupo do que a linha abre. */
data class ViewRowGroup(
    val title: String,
    val caption: String,
    val chips: List<String>,
)

data class ViewRow(
    val title: String,
    val caption: String? = null,
    val amount: List<ViewAmount> = emptyList(),
    val amountSay: String? = null,
    /** O que a linha abre; vazio, ela não abre. */
    val groups: List<ViewRowGroup> = emptyList(),
)

data class ViewPair(
    val label: String,
    val value: String,
)

data class ViewColumn(
    val label: String,
    /** O nome inteiro da coluna abreviada. */
    val hint: String? = null,
    val strong: Boolean = false,
)

/** A linha da tabela: a primeira célula é o nome dela; célula sem valor é `null`. */
data class ViewTableRow(
    val cells: List<String?>,
    /** De 0 a 100: a barra depois da primeira célula. */
    val bar: Double? = null,
    val faded: Boolean = false,
)

/** A média de cada medida marcada entre o mínimo e o máximo; [position] vai de 0 a 100. */
data class ViewRange(
    val label: String,
    val value: String,
    val min: String,
    val max: String,
    val position: Double,
)

data class ViewScaleItem(
    val label: String,
    val value: String,
    val amount: Double,
)

data class ViewPoint(
    val x: Double,
    val y: Double,
)

/** Um ponto de uma série: [text] é o valor como se lê. */
data class ViewMeasure(
    val label: String,
    val value: Double,
    val text: String,
)

data class ViewGoal(
    val value: Double,
    val text: String,
)

enum class ViewTextStyle { Body, Foot, Meta }

enum class ViewStatusTone { Pending, Error, Info }

enum class ViewSectionStyle { Rule, List, Head, Sub }

/** Um bloco da tela. */
sealed interface ViewBlock {
    data class Title(
        val text: String,
        val large: Boolean = false,
    ) : ViewBlock

    data class Figures(
        val main: ViewFigure,
        val side: ViewFigure? = null,
        val large: Boolean = false,
    ) : ViewBlock

    data class Progress(
        val percent: Double,
        val color: ViewColor,
        val label: String? = null,
        val value: String? = null,
        val say: String? = null,
    ) : ViewBlock

    data class Stats(
        val items: List<ViewStat>,
    ) : ViewBlock

    data class Parts(
        val items: List<ViewPart>,
        val columns: Boolean = false,
        val bar: ViewPartsBar = ViewPartsBar.Thin,
        val dense: Boolean = false,
        val say: String? = null,
    ) : ViewBlock

    data class Facts(
        val items: List<ViewFact>,
        val dense: Boolean = false,
    ) : ViewBlock

    data class Rows(
        val items: List<ViewRow>,
        val large: Boolean = false,
    ) : ViewBlock

    data class Pairs(
        val items: List<ViewPair>,
    ) : ViewBlock

    data class Steps(
        val items: List<String>,
    ) : ViewBlock

    data class Table(
        val columns: List<ViewColumn>,
        val rows: List<ViewTableRow>,
        /** Colunas com mais espaço entre si: as tabelas dos tipos da pessoa e do chat. */
        val roomy: Boolean = false,
    ) : ViewBlock

    data class Ranges(
        val items: List<ViewRange>,
    ) : ViewBlock

    data class Scale(
        val max: Int,
        val items: List<ViewScaleItem>,
    ) : ViewBlock

    data class Route(
        val width: Double,
        val height: Double,
        val points: List<ViewPoint>,
        val say: String? = null,
    ) : ViewBlock

    data class Bars(
        val items: List<ViewMeasure>,
        val goal: ViewGoal? = null,
    ) : ViewBlock

    data class Line(
        val items: List<ViewMeasure>,
        val goal: ViewGoal? = null,
    ) : ViewBlock

    data class Text(
        val text: String,
        val style: ViewTextStyle = ViewTextStyle.Body,
    ) : ViewBlock

    data class Status(
        val text: String,
        val tone: ViewStatusTone,
    ) : ViewBlock

    data class Section(
        val title: String,
        val children: List<ViewBlock>,
        val style: ViewSectionStyle = ViewSectionStyle.Rule,
        val count: Int? = null,
        val badge: String? = null,
    ) : ViewBlock

    data class Group(
        val children: List<ViewBlock>,
        val label: String? = null,
    ) : ViewBlock

    /** Um bloco de um servidor mais novo (ou um que o app não leu): só o texto dele, quando veio. */
    data class Unknown(
        val say: String?,
    ) : ViewBlock
}

/** A receita de uma refeição dentro da tela dela: a seção de cabeçalho (`recipeBlocks` de `view/meal-view.ts`). */
fun recipeSections(view: ArtifactView?): List<ViewBlock> =
    view?.blocks.orEmpty().filter { it is ViewBlock.Section && it.style == ViewSectionStyle.Head }
