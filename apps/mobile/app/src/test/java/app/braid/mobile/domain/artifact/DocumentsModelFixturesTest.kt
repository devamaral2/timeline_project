package app.braid.mobile.domain.artifact

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** As regras de texto dos artefatos, conferidas contra as saídas das funções do web (`documents-model.json`). */
class DocumentsModelFixturesTest {
    private val model = Fixtures.json("documents-model").jsonObject
    private val now = Instant.parse(model.getValue("now").jsonPrimitive.content)

    private fun cases(name: String): List<JsonObject> = model.getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonElement.text(): String = jsonPrimitive.content

    private fun JsonObject.number(name: String): Double = getValue(name).jsonPrimitive.doubleOrNull!!

    @Test
    fun `the types keep the web order, label and visual type`() {
        assertEquals(model.getValue("typeOrder").jsonArray.map { it.text() }, ArtifactType.known.map { it.code })
        for (case in cases("labels")) {
            val type = ArtifactType.fromCode(case.getValue("type").text())
            assertEquals(case.getValue("label").text(), artifactTypeLabel(type))
            assertEquals(case.getValue("visual").text(), artifactVisualType(type))
        }
    }

    @Test
    fun `the list caption counts like the web`() {
        for (case in cases("counts")) {
            assertEquals(case.getValue("label").text(), artifactCountLabel(case.getValue("count").text().toInt()))
        }
    }

    @Test
    fun `when labels say today, yesterday, tomorrow or the short date`() {
        for (case in cases("whenLabels")) {
            assertEquals(case.getValue("label").text(), whenLabel(Instant.parse(case.getValue("instant").text()), now))
        }
    }

    @Test
    fun `the repeated title leaves the markdown body`() {
        for (case in cases("markdown")) {
            val artifact = artifact(case.getValue("name").text(), TextData(case.getValue("body").text()))
            assertEquals("body: ${case.getValue("body").text()}", case.getValue("result").text(), markdownBodyOf(artifact))
        }
    }

    @Test
    fun `only text and router have a markdown body`() {
        val food = artifact("Almoço", SleepData(450.0, 87.0), ArtifactType.Sleep)
        assertEquals("", markdownBodyOf(food))
        assertEquals("Roteia", markdownBodyOf(artifact("R", TextData("Roteia"), ArtifactType.Router)))
    }

    @Test
    fun `decimals and durations are written like the web`() {
        for (case in cases(
            "decimals",
        )) {
            assertEquals("${case.number("value")}", case.getValue("result").text(), formatDecimal(case.number("value")))
        }
        for (case in cases(
            "minutes",
        )) {
            assertEquals("${case.number("value")}", case.getValue("result").text(), formatMinutes(case.number("value")))
        }
    }

    @Test
    fun `macro shares weigh the calories like the web`() {
        for (case in cases("macros")) {
            val totals =
                FoodTotals(0.0, case.number("totalProteinGrams"), case.number("totalCarbohydrateGrams"), case.number("totalFatGrams"))
            val expected = case.getValue("result").jsonArray.map { it.text().toInt() }
            assertEquals(expected, macroShares(totals).toList())
        }
    }

    private fun artifact(
        name: String,
        data: ArtifactData,
        type: ArtifactType = ArtifactType.Text,
    ) = Artifact(
        id = "doc",
        name = name,
        type = type,
        data = data,
        global = false,
        tags = emptyList(),
        revision = 1,
        createdAt = now,
        updatedAt = now,
    )
}
