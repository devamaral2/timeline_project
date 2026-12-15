package app.braid.mobile.domain.artifact

import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/**
 * Salvos (ADR 0048): o painel, o painel aberto, o gesto da linha e o artefato logo depois do gesto, conferidos contra as saídas das
 * funções do web (`documents-saved.json`).
 */
class ArtifactSavedFixturesTest {
    private val fixture = Fixtures.json("documents-saved").jsonObject
    private val json = Json { ignoreUnknownKeys = true }

    private val artifacts: List<Artifact> =
        fixture.getValue("artifacts").jsonArray.map { json.decodeFromJsonElement(ArtifactDto.serializer(), it).toDomain() }

    private fun texts(name: String): List<String> = fixture.getValue(name).jsonArray.map { it.jsonPrimitive.content }

    private fun cases(name: String): List<JsonObject> = fixture.getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = get(name)?.takeIf { it != JsonNull }?.jsonPrimitive?.content

    @Test
    fun `Salvos lists the saved artifacts, the latest first, and a tie keeps the received order`() {
        assertEquals(texts("saved"), savedArtifactsOf(artifacts).map { it.id })
        assertEquals(listOf("doc-food", "doc-text", "doc-sleep"), savedArtifactsOf(artifacts).map { it.id })
    }

    @Test
    fun `the screen opens on Salvos only when something is saved`() {
        assertEquals(fixture.getValue("initialPanel").jsonPrimitive.content, initialPanelOf(artifacts))
        assertEquals(
            fixture.getValue("initialPanelWithoutSaved").jsonPrimitive.content,
            initialPanelOf(artifacts.filter { it.bookmarkedAt == null }),
        )
        assertEquals(fixture.getValue("initialPanelEmpty").jsonPrimitive.content, initialPanelOf(emptyList()))
    }

    @Test
    fun `the strip of a saved list has every type and the first type with artifacts is where an unsaved screen opens`() {
        val expected = cases("allGroups").map { it.text("type") to it.getValue("ids").jsonArray.map { id -> id.jsonPrimitive.content } }
        assertEquals(expected, allArtifactTypeGroupsOf(artifacts).map { group -> group.typeCode to group.artifacts.map { it.id } })
        // A tela sem nada salvo abre no primeiro tipo que tem artefato, não na primeira coluna da faixa (os textos).
        val unsaved = artifacts.filter { it.bookmarkedAt == null }
        assertEquals("news", initialPanelOf(unsaved))
        assertEquals("text", allArtifactTypeGroupsOf(unsaved).first().typeCode)
    }

    @Test
    fun `the open panel is the chosen one, or the first type when it left the view, and Salvos without any type`() {
        val groups = artifactTypeGroupsOf(artifacts)
        assertEquals(texts("groups"), groups.map { it.typeCode })
        cases("open").forEach { case ->
            assertEquals("chosen ${case.textOrNull("chosen")}", case.text("key"), openPanelKey(groups, case.textOrNull("chosen")))
        }
        cases("openWithoutGroups").forEach { case ->
            assertEquals(case.text("key"), openPanelKey(emptyList(), case.textOrNull("chosen")))
        }
    }

    @Test
    fun `the open index counts Salvos as the first column`() {
        val groups = artifactTypeGroupsOf(artifacts)
        assertEquals(0, openPanelIndex(groups, SAVED_PANEL_KEY))
        assertEquals(1, openPanelIndex(groups, null))
        assertEquals(1 + groups.indexOfFirst { it.typeCode == "food" }, openPanelIndex(groups, "food"))
        assertEquals(0, openPanelIndex(emptyList(), "food"))
    }

    @Test
    fun `the swipe saves what is not saved and unsaves what is, and in the type panel the row returns`() {
        cases("swipes").forEach { case ->
            val artifact = artifacts.first { it.id == case.text("id") }
            val panel = if (case.text("panel") == "saved") ArtifactSwipePanel.Saved else ArtifactSwipePanel.Type
            val action = artifactSwipe(artifact, panel)!!
            assertEquals(case.text("label"), action.label)
            assertEquals(case.getValue("bookmarked").jsonPrimitive.boolean, action.bookmarked)
            assertEquals(case.getValue("returns").jsonPrimitive.boolean, action.returns)
        }
    }

    @Test
    fun `a global artifact cannot be saved, so its row does not slide`() {
        assertNull(artifactSwipe(artifacts.first().copy(global = true), ArtifactSwipePanel.Type))
    }

    @Test
    fun `after the swipe the artifact shows the new state, and saving again keeps the first instant`() {
        val now = Instant.parse("2026-09-14T15:00:00.000Z")
        cases("after").forEach { case ->
            val artifact = artifacts.first { it.id == case.text("id") }
            val shown = afterBookmark(artifact, case.getValue("bookmarked").jsonPrimitive.boolean, now)
            assertEquals(case.textOrNull("bookmarkedAt")?.let(Instant::parse), shown.bookmarkedAt)
        }
    }
}
