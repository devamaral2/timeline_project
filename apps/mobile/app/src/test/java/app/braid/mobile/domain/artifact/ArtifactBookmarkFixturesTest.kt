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
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * Salvos (ADR 0048): o gesto da linha e o artefato logo depois dele, conferidos contra as saídas das funções do web (`documents-bookmark.json`).
 */
class ArtifactBookmarkFixturesTest {
    private val fixture = Fixtures.json("documents-bookmark").jsonObject
    private val json = Json { ignoreUnknownKeys = true }

    private val artifacts: List<Artifact> =
        fixture.getValue("artifacts").jsonArray.map { json.decodeFromJsonElement(ArtifactDto.serializer(), it).toDomain() }

    private fun cases(name: String): List<JsonObject> = fixture.getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = get(name)?.takeIf { it != JsonNull }?.jsonPrimitive?.content

    @Test
    fun `the swipe saves what is not saved and unsaves what is, and the row always returns`() {
        cases("swipes").forEach { case ->
            val artifact = artifacts.first { it.id == case.text("id") }
            val action = artifactSwipe(artifact)!!
            assertEquals(case.text("label"), action.label)
            assertEquals(case.getValue("bookmarked").jsonPrimitive.boolean, action.bookmarked)
            assertEquals(case.getValue("returns").jsonPrimitive.boolean, action.returns)
            assertTrue(action.returns)
        }
    }

    @Test
    fun `a global artifact cannot be saved, so its row does not slide`() {
        assertNull(artifactSwipe(artifacts.first().copy(global = true)))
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
