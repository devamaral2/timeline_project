package app.braid.mobile.core.designsystem

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.projects.ProjectDto
import app.braid.mobile.data.projects.ProjectMarkCatalogDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectMarkCatalog
import app.braid.mobile.domain.project.glyphFrame
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** O que a marca de um projeto desenha, dada a referência que a API manda e o catálogo do servidor. */
class ProjectMarkTest {
    private val catalog: ProjectMarkCatalog =
        BraidJson.decodeFromString<ProjectMarkCatalogDto>(Fixtures.text("project-mark-catalog")).toDomain()

    private val projects: Map<String, Project> =
        BraidJson
            .decodeFromString<List<ProjectDto>>(Fixtures.text("projects-list"))
            .map { it.toDomain() }
            .associateBy { it.name }

    private val schemes =
        listOf(
            Triple("light", false, false),
            Triple("dark", true, false),
            Triple("black", true, true),
        )

    @Test
    fun `a project is drawn with the catalog paths of its glyph, framed by the drawing`() {
        val drawing = checkNotNull(projectMarkDrawing(projects.getValue("timeline_project"), catalog, dark = false))

        val paths = catalog.glyphs.single { it.id == "sun" }.paths
        val frame = glyphFrame(paths, 16.0, catalog.grid.toDouble())
        assertEquals(paths, drawing.parts.map { it.pathData })
        assertEquals(frame.side.toFloat(), drawing.side)
        assertEquals(frame.strokeWidth.toFloat(), drawing.strokeWidth)
        assertEquals(Offset(frame.minX.toFloat(), frame.minY.toFloat()), drawing.origin)
    }

    @Test
    fun `the colour is the hue of the reference in the tone of each theme`() {
        val tones = Fixtures.json("project-mark-tones").jsonObject
        for ((scheme, dark, black) in schemes) {
            for (entry in tones.getValue(scheme).jsonArray) {
                val tone = entry.jsonObject
                val hue = tone.getValue("hue").jsonPrimitive.intOrNull
                val project = projects.getValue("timeline_project").copy(hue = hue)

                val drawing = checkNotNull(projectMarkDrawing(project, catalog, dark, black))

                assertEquals("$scheme $hue", tone.getValue("color").jsonPrimitive.content, hex(drawing.color))
            }
        }
    }

    @Test
    fun `the colour does not come from the name nor from the chosen colour id`() {
        val project = projects.getValue("timeline_project")
        val renamed = project.copy(name = "outro nome", color = "teal")

        assertEquals(
            projectMarkDrawing(project, catalog, dark = false),
            projectMarkDrawing(renamed, catalog, dark = false),
        )
    }

    @Test
    fun `there is nothing to draw without a catalog, for an unknown glyph or for a project not saved yet`() {
        val project = projects.getValue("timeline_project")

        assertNull(projectMarkDrawing(project, null, dark = false))
        assertNull(projectMarkDrawing(project.copy(glyph = "ainda-nao-existe"), catalog, dark = false))
        assertNull(projectMarkDrawing(Project.Personal, catalog, dark = false))
    }

    @Test
    fun `every glyph the server has parses on Android`() {
        assertTrue(catalog.glyphs.isNotEmpty())
        for (glyph in catalog.glyphs) {
            for (path in glyph.paths) {
                assertTrue("traço vazio em ${glyph.id}", PathParser().parsePathString(path).toNodes().isNotEmpty())
            }
        }
    }

    private fun hex(color: Color): String = "#%06x".format(color.toArgb() and 0xFFFFFF)
}
