package app.braid.mobile.domain.project

import app.braid.mobile.domain.task.plainText
import kotlinx.coroutines.flow.StateFlow

data class ProjectGlyphCategory(
    val id: String,
    val label: String,
)

data class ProjectGlyph(
    val id: String,
    val label: String,
    /** O `id` de uma categoria. */
    val category: String,
    /** Os traços, cada um um `d` de SVG, sem preenchimento. */
    val paths: List<String>,
)

data class ProjectColorOption(
    val id: String,
    val label: String,
    /** O matiz OKLCH (0 a 359), ou nulo na cor neutra. */
    val hue: Int?,
)

/** Uma categoria e os glifos dela que o seletor mostra. */
data class ProjectGlyphSection(
    val category: ProjectGlyphCategory,
    val glyphs: List<ProjectGlyph>,
)

/**
 * O catálogo da marca do projeto (`projectMarkCatalogSchema`): o que o servidor oferece, na ordem em que se mostra. Um
 * glifo novo chega por aqui, sem mexer no app.
 */
data class ProjectMarkCatalog(
    val version: String,
    /** O lado da grade quadrada dos traços e a espessura deles, em unidades da grade. */
    val grid: Float,
    val strokeWidth: Float,
    val categories: List<ProjectGlyphCategory>,
    val glyphs: List<ProjectGlyph>,
    val colors: List<ProjectColorOption>,
) {
    private val glyphsById = glyphs.associateBy { it.id }
    private val colorsById = colors.associateBy { it.id }

    fun glyph(id: String?): ProjectGlyph? = id?.let(glyphsById::get)

    fun color(id: String?): ProjectColorOption? = id?.let(colorsById::get)

    /**
     * O seletor com a busca [query], que não distingue acentos nem maiúsculas: o nome da categoria traz todos os glifos
     * dela, e o do glifo (ou o id) só ele. Categoria sem glifo achado some.
     */
    fun search(query: String): List<ProjectGlyphSection> {
        val needle = plainText(query.trim())
        return categories.mapNotNull { category ->
            val whole = needle.isEmpty() || plainText(category.label).contains(needle)
            val found =
                glyphs.filter {
                    it.category == category.id && (whole || plainText(it.label).contains(needle) || plainText(it.id).contains(needle))
                }
            if (found.isEmpty()) null else ProjectGlyphSection(category, found)
        }
    }
}

/** O catálogo no aparelho: a cópia guardada vale sem rede. */
interface ProjectMarkCatalogRepository {
    /** O que há à mão; nulo antes de a cópia guardada ser lida ou de a primeira busca chegar. */
    val catalog: StateFlow<ProjectMarkCatalog?>

    /** Ao abrir o app: lê a cópia guardada e pergunta ao servidor se ela mudou. Uma falha mantém a cópia. */
    suspend fun refresh()

    /**
     * Um projeto cita [glyph]: se o catálogo não o conhece, busca de novo. Respondida a busca, o glifo só é pedido
     * outra vez depois do próximo [refresh]; a que falha vale só para as linhas que esperavam por ela.
     */
    suspend fun lookUp(glyph: String)
}

/**
 * Como o projeto fica com a escolha em curso no editor, antes de salvar: sem glifo ou sem cor escolhidos, vale a marca
 * automática que o servidor resolveu. Sem ela (servidor antigo), o que é automático não tem prévia.
 */
fun ProjectInfo.markPreview(
    glyph: String?,
    color: String?,
    catalog: ProjectMarkCatalog?,
): Project {
    val chosenColor = catalog?.color(color)
    return project.copy(
        glyph = glyph ?: automatic?.glyph,
        glyphChosen = glyph != null,
        hue =
            when {
                color == null -> automatic?.hue
                chosenColor != null -> chosenColor.hue
                else -> project.hue
            },
        color = color,
    )
}

/** Resumo curto da aparência do projeto no editor: o que é escolhido pelo rótulo do catálogo, o resto "automático". */
fun projectAppearanceSummary(
    project: Project,
    catalog: ProjectMarkCatalog?,
): String {
    if (!project.glyphChosen && project.color == null) return "Automático"
    val glyphLabel =
        if (project.glyphChosen) catalog?.glyph(project.glyph)?.label ?: project.glyph.orEmpty() else "Glifo automático"
    val colorLabel = project.color?.let { catalog?.color(it)?.label ?: it } ?: "Cor automática"
    return "$glyphLabel · $colorLabel"
}
