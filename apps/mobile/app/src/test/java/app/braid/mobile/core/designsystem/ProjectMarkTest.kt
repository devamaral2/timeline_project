package app.braid.mobile.core.designsystem

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import app.braid.mobile.domain.project.Project
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A marca do projeto de `packages/theme` (`project-mark.ts`), conferida contra o fixture gerado da função do web. */
class ProjectMarkTest {
    @Test
    fun `all 132 glyphs and 10 categories match packages theme and parse on Android`() {
        val fixture = Fixtures.json("project-marks").jsonObject
        val categories = fixture.getValue("categories").jsonArray
        assertEquals(10, categories.size)
        assertEquals(categories.size, ProjectGlyphCategories.size)
        for ((index, entry) in categories.withIndex()) {
            val category = entry.jsonObject
            val id = category.getValue("id").jsonPrimitive.content
            val label = category.getValue("label").jsonPrimitive.content
            assertEquals(ProjectGlyphCategory(id, label), ProjectGlyphCategories[index])
        }

        val glyphs = fixture.getValue("glyphs").jsonArray
        assertEquals(132, glyphs.size)
        assertEquals(glyphs.size, ProjectGlyphOptions.size)
        for ((index, entry) in glyphs.withIndex()) {
            val glyph = entry.jsonObject
            val id = glyph.getValue("id").jsonPrimitive.content
            val label = glyph.getValue("label").jsonPrimitive.content
            val category = glyph.getValue("category").jsonPrimitive.content
            assertEquals(ProjectGlyphOption(id, label, category), ProjectGlyphOptions[index])
            val expectedPaths = glyph.getValue("paths").jsonArray.map { it.jsonPrimitive.content }
            val actualPaths = projectGlyphParts(id).map { it.pathData }
            assertEquals("traços de $id", expectedPaths, actualPaths)
            for (pathData in actualPaths) {
                assertTrue("traço vazio em $id", PathParser().parsePathString(pathData).toNodes().isNotEmpty())
            }
        }
    }

    @Test
    fun `all 8 predefined colors match packages theme`() {
        val fixture = Fixtures.json("project-marks").jsonObject
        val colors = fixture.getValue("colors").jsonArray
        assertEquals(8, colors.size)
        assertEquals(colors.size, ProjectColorOptions.size)
        for ((index, entry) in colors.withIndex()) {
            val color = entry.jsonObject
            val id = color.getValue("id").jsonPrimitive.content
            val label = color.getValue("label").jsonPrimitive.content
            val hue = color.getValue("hue").let { if (it is JsonNull) null else it.jsonPrimitive.intOrNull }
            assertEquals(ProjectColorOption(id, label, hue), ProjectColorOptions[index])
        }
    }

    @Test
    fun `the glyphs and colours match what the web gives in all schemes`() {
        val fixture = Fixtures.json("project-marks").jsonObject
        val schemes =
            listOf(
                Triple("light", false, false),
                Triple("dark", true, false),
                Triple("black", true, true),
            )
        for ((scheme, dark, black) in schemes) {
            for (entry in fixture.getValue(scheme) as JsonArray) {
                val expected = entry.jsonObject
                val name = expected.getValue("name").jsonPrimitive.content
                val personal =
                    expected
                        .getValue("personal")
                        .jsonPrimitive.content
                        .toBoolean()
                val customGlyph = expected["customGlyph"]?.jsonPrimitive?.content
                val customColor = expected["customColor"]?.jsonPrimitive?.content
                val project = Project("id", name, personal, glyph = customGlyph, color = customColor)
                val color = projectMarkColor(project, dark, black)
                val label = "$scheme $name (${customGlyph ?: "auto"}/${customColor ?: "auto"})"
                assertEquals(label, expected.getValue("glyph").jsonPrimitive.content, projectGlyphId(project))
                assertEquals(label, expected.getValue("color").jsonPrimitive.content, hex(color))
                assertEquals(label, expected["hue"]?.jsonPrimitive?.intOrNull, projectHueOf(project))
            }
        }
    }

    private fun hex(color: Color): String = "#%06x".format(color.toArgb() and 0xFFFFFF)
}
