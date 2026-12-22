package app.braid.mobile.domain.project

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.projects.ProjectMarkCatalogDto
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** O enquadramento do glifo de projeto, contra o que a função do web calcula para cada glifo do catálogo. */
class GlyphFrameTest {
    @Test
    fun `every glyph of the server is framed like the web does`() {
        val frames = Fixtures.json("project-mark-frames").jsonArray
        assertTrue(frames.isNotEmpty())
        val catalog = BraidJson.decodeFromString<ProjectMarkCatalogDto>(Fixtures.text("project-mark-catalog")).toDomain()
        for (entry in frames) {
            val expected = entry.jsonObject

            fun number(name: String): Double = expected.getValue(name).jsonPrimitive.double
            val id = expected.getValue("id").jsonPrimitive.content
            val size = expected.getValue("size").jsonPrimitive.int
            val paths = catalog.glyphs.single { it.id == id }.paths

            val frame = glyphFrame(paths, size.toDouble(), catalog.grid.toDouble())

            assertEquals("$id $size minX", number("minX"), frame.minX, TOLERANCE)
            assertEquals("$id $size minY", number("minY"), frame.minY, TOLERANCE)
            assertEquals("$id $size side", number("side"), frame.side, TOLERANCE)
            assertEquals("$id $size stroke", number("strokeWidth"), frame.strokeWidth, TOLERANCE)
        }
    }

    private companion object {
        const val TOLERANCE = 1e-6
    }
}
