package app.braid.mobile.domain.project

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.projects.ProjectInfoDto
import app.braid.mobile.data.projects.ProjectMarkCatalogDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** O seletor e o resumo da aparência, a partir do catálogo e das respostas do `PATCH`. */
class ProjectAppearanceTest {
    private val catalog =
        BraidJson.decodeFromString<ProjectMarkCatalogDto>(Fixtures.text("project-mark-catalog")).toDomain()

    /** Glifo e cor escolhidos (`knot`, `teal`); o automático dele é `sun`, matiz 227. */
    private val chosen = info("project-detail-info-appearance-saved")

    /** Tudo automático. */
    private val automatic = info("project-detail-info-saved")

    private fun info(name: String) = BraidJson.decodeFromString<ProjectInfoDto>(Fixtures.text(name)).toDomain()

    @Test
    fun `without a choice the preview shows the automatic mark of the project`() {
        val preview = chosen.markPreview(glyph = null, color = null, catalog = catalog)

        assertEquals("sun", preview.glyph)
        assertEquals(227, preview.hue)
        assertFalse(preview.glyphChosen)
        assertEquals("Automático", projectAppearanceSummary(preview, catalog))
    }

    @Test
    fun `a chosen glyph and colour take over in the preview`() {
        val preview = automatic.markPreview(glyph = "knot", color = "teal", catalog = catalog)

        assertEquals("knot", preview.glyph)
        assertEquals(185, preview.hue)
        assertTrue(preview.glyphChosen)
        assertEquals("Nó / entrelaçado · Verde-água", projectAppearanceSummary(preview, catalog))
    }

    @Test
    fun `the neutral colour has no hue, and each half can stay automatic`() {
        val neutral = automatic.markPreview(glyph = null, color = "neutral", catalog = catalog)

        assertEquals(null, neutral.hue)
        assertEquals("Glifo automático · Neutro", projectAppearanceSummary(neutral, catalog))
        assertEquals(
            "Nó / entrelaçado · Cor automática",
            projectAppearanceSummary(automatic.markPreview("knot", null, catalog), catalog),
        )
    }

    @Test
    fun `the picker lists the glyphs by category, in the catalog order`() {
        val sections = catalog.search("")

        assertEquals(catalog.categories, sections.map { it.category })
        assertEquals(catalog.glyphs, sections.flatMap { it.glyphs })
    }

    @Test
    fun `the search ignores accents and also finds a whole category`() {
        assertTrue(catalog.search("NO").flatMap { it.glyphs }.any { it.id == "knot" })
        val food = catalog.search("comida")

        assertEquals(listOf("food"), food.map { it.category.id })
        assertEquals(catalog.glyphs.filter { it.category == "food" }, food.single().glyphs)
        assertTrue(catalog.search("nada com este nome").isEmpty())
    }
}
