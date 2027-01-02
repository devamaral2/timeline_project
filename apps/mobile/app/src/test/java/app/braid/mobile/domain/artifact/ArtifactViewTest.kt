package app.braid.mobile.domain.artifact

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.decodeArtifactView
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A tela do artefato (ADR 0074): o que o servidor monta (`artifact-view.json`) chega inteiro nos blocos do app. */
class ArtifactViewTest {
    private val fixture = Fixtures.json("artifact-view").jsonObject
    private val artifacts =
        fixture.getValue("artifacts").jsonArray.map {
            BraidJson.decodeFromJsonElement(ArtifactDto.serializer(), it).toDomain()
        }
    private val extra = decodeArtifactView(fixture.getValue("extra"))!!
    private val newer = decodeArtifactView(fixture.getValue("newer"))!!

    private fun view(id: String): ArtifactView = artifacts.single { it.id == id }.view!!

    private fun all(blocks: List<ViewBlock>): List<ViewBlock> =
        blocks.flatMap {
            when (it) {
                is ViewBlock.Section -> listOf(it) + all(it.children)
                is ViewBlock.Group -> listOf(it) + all(it.children)
                else -> listOf(it)
            }
        }

    private inline fun <reified T : ViewBlock> ArtifactView.every(): List<T> = all(blocks).filterIsInstance<T>()

    @Test
    fun `every block of the contract is read, none as unknown`() {
        val blocks = artifacts.flatMap { all(it.view!!.blocks) } + all(extra.blocks)

        assertTrue(blocks.none { it is ViewBlock.Unknown })
        assertEquals(
            fixture
                .getValue("blockTypes")
                .jsonArray
                .map { it.jsonPrimitive.content }
                .toSet(),
            blocks.map { it.javaClass.simpleName.lowercase() }.toSet(),
        )
    }

    @Test
    fun `the screen keeps the android sizes of the night and the capsule hue of the watch workout`() {
        val nights = artifacts.filter { it.type == ArtifactType.Sleep }
        val workouts = artifacts.filter { it.typeCode in listOf("walking_running", "treadmill", "free_training") }

        assertTrue(nights.isNotEmpty() && workouts.isNotEmpty())
        assertTrue(nights.all { night -> artifactScreenOf(night)!!.every<ViewBlock.Figures>().all { it.large } })
        workouts.forEach { workout ->
            val screen = artifactScreenOf(workout)!!
            assertEquals(artifactTypeHue(workout.typeCode), screen.hue)
            assertEquals(workout.view!!.blocks, screen.blocks)
        }
    }

    @Test
    fun `a saved page keeps its text and brings the author, the day and the summary above it`() {
        val page = BraidJson.decodeFromJsonElement(ArtifactDto.serializer(), Fixtures.json("documents-detail-web-page")).toDomain()
        val screen = artifactScreenOf(page)!!

        assertEquals(ArtifactType.WebPage, page.type)
        assertTrue(markdownBodyOf(page).startsWith("Fonte: [Jardim]"))
        val facts = screen.every<ViewBlock.Facts>().single()
        assertEquals(listOf("Ana Prado", "30/12/2026"), facts.items.map { it.value })
        assertEquals(listOf("Resumo"), screen.every<ViewBlock.Section>().map { it.title })
    }

    @Test
    fun `a meal brings its figures, macros, foods and recipe`() {
        val meal = view("doc-food")
        val figures = meal.every<ViewBlock.Figures>().single()
        val macros = meal.every<ViewBlock.Parts>().single()
        val foods = meal.every<ViewBlock.Rows>().single()

        assertEquals(true, figures.large)
        assertEquals(listOf(ViewAmount("612,5", "kcal")), figures.main.amount)
        assertTrue(macros.columns)
        assertEquals(
            listOf(ViewColor.MacroProtein, ViewColor.MacroCarbs, ViewColor.MacroFat),
            macros.items.map { it.color },
        )
        assertEquals("4 colheres", foods.items.first().caption)
        assertEquals("156 quilocalorias consumidas", foods.items.first().amountSay)
        assertEquals(1, recipeSections(meal).size)
        assertEquals("Informações nutricionais", meal.every<ViewBlock.Group>().single().label)
    }

    @Test
    fun `a meal being calculated or that failed is the text and the warning`() {
        assertEquals(
            ViewStatusTone.Pending,
            view("doc-food-pending").every<ViewBlock.Status>().single().tone,
        )
        assertEquals(
            ViewStatusTone.Error,
            view("doc-food-failed").every<ViewBlock.Status>().single().tone,
        )
    }

    @Test
    fun `a session of the watch keeps its hue, splits, ranges, zones and route`() {
        val walk = view("doc-walk")
        val splits = walk.every<ViewBlock.Table>().single()

        assertEquals(134.8, walk.hue!!, 0.0)
        assertTrue(walk.loose)
        assertTrue(splits.rows.all { it.bar != null })
        assertTrue(splits.columns.any { it.strong })
        assertFalse(splits.roomy)
        assertTrue(
            walk
                .every<ViewBlock.Ranges>()
                .single()
                .items
                .isNotEmpty(),
        )
        assertTrue(
            walk
                .every<ViewBlock.Route>()
                .single()
                .points.size > 1,
        )
    }

    @Test
    fun `a type of the person brings its name, hue and every block of its layout`() {
        val custom = artifacts.single { it.id == "doc-custom" }
        val drawing = custom.view!!

        assertEquals(ArtifactType.Custom, custom.type)
        assertEquals("Escalada", artifactTypeName(custom))
        assertEquals(312.0, drawing.hue!!, 0.0)
        assertEquals(
            20.0,
            drawing
                .every<ViewBlock.Bars>()
                .single()
                .goal!!
                .value,
            0.0,
        )
        assertEquals(
            3,
            drawing
                .every<ViewBlock.Line>()
                .single()
                .items.size,
        )
        assertEquals(5, drawing.every<ViewBlock.Scale>().single().max)
        assertTrue(drawing.every<ViewBlock.Table>().single().roomy)
    }

    @Test
    fun `the detail of a type of the person decodes`() {
        val artifact =
            BraidJson
                .decodeFromJsonElement(ArtifactDto.serializer(), Fixtures.json("documents-detail-custom"))
                .toDomain()

        assertEquals("mountain", artifact.customType?.icon)
        assertTrue(artifact.view!!.blocks.isNotEmpty())
    }

    @Test
    fun `what a newer server sends never fails the reading`() {
        val blocks = newer.blocks

        assertEquals(40.0, newer.hue!!, 0.0)
        assertEquals(false, newer.loose)
        assertEquals(ViewBlock.Unknown("Mapa da largada à chegada"), blocks[0])
        assertEquals(ViewBlock.Unknown(null), blocks[1])
        assertEquals(ViewColor.Faint, (blocks[2] as ViewBlock.Progress).color)
        val parts = blocks[3] as ViewBlock.Parts
        assertEquals(false, parts.columns)
        assertEquals(ViewPartsBar.Thin, parts.bar)
        assertEquals(ViewColor.Faint, parts.items.single().color)
        assertEquals(ViewTone.Neutral, (blocks[4] as ViewBlock.Stats).items.single().tone)
        assertEquals(ViewStatusTone.Info, (blocks[5] as ViewBlock.Status).tone)
        val section = blocks[6] as ViewBlock.Section
        assertEquals(ViewSectionStyle.Rule, section.style)
        assertEquals(ViewTextStyle.Body, (section.children.single() as ViewBlock.Text).style)
    }

    @Test
    fun `an answer without a drawing, or with one that is not a drawing, has none`() {
        assertNull(decodeArtifactView(null))
        assertNull(decodeArtifactView(JsonNull))
        assertNull(decodeArtifactView(fixture.getValue("blockTypes")))
    }
}
