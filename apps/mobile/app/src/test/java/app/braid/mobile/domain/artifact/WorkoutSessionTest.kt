package app.braid.mobile.domain.artifact

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.domain.request.editEntityTypeOfArtifact
import app.braid.mobile.domain.task.hasInlineContent
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** O treino do relógio: a linha de lista do web, campo a campo, e os textos que o app ainda escreve sozinho. */
class WorkoutSessionTest {
    private val fixture = Fixtures.json("workout-session").jsonObject
    private val sessions = fixture.getValue("sessions").jsonArray.map { it.jsonObject }

    private fun artifactOf(case: JsonObject): Artifact =
        BraidJson.decodeFromJsonElement(ArtifactDto.serializer(), case.getValue("artifact")).toDomain()

    @Test
    fun `the list row of a session is what the web wrote`() {
        val now = Instant.parse(fixture.getValue("now").jsonPrimitive.content)
        for (case in sessions) {
            val artifact = artifactOf(case)
            val facts = artifactRowFacts(artifact, now)
            val web = case.getValue("facts").jsonObject
            val layout = artifactRowLayout(facts)
            val webLayout = case.getValue("layout").jsonObject

            val support = web.objects("support").map { it.text("text") to it.textOrNull("style") }
            assertEquals(artifact.id, support, facts.support.map { it.text to it.style?.code })
            assertEquals(artifact.id, web.getValue("tags").jsonArray.map { it.jsonPrimitive.content }, facts.tags)
            assertNull(artifact.id, facts.figure)
            assertEquals(artifact.id, webLayout.text("updated"), layout.updated)
            assertEquals(artifact.id, webLayout.text("description"), layout.description)
        }
    }

    @Test
    fun `a session shows inside the task and has no way to be edited`() {
        for (artifact in sessions.map { artifactOf(it) }) {
            assertTrue(artifact.id, hasInlineContent(artifact))
            assertNull(artifact.id, editEntityTypeOfArtifact(artifact.type, artifact.global))
            assertEquals(artifact.id, false, artifact.type.isFreeText)
        }
    }

    @Test
    fun `clock, kilometres and pace are written as the web writes them`() {
        for (case in fixtureCases("workout-session", "workoutClock")) {
            assertEquals(case.toString(), case.resultString, workoutClock(case.args[0].jsonPrimitive.double))
        }
        for (case in fixtureCases("workout-session", "workoutKilometres")) {
            assertEquals(case.toString(), case.resultString, workoutKilometres(case.args[0].jsonPrimitive.double))
        }
        for (case in fixtureCases("workout-session", "workoutPaceSeconds")) {
            val meters =
                case.args[0]
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.double
            val expected =
                case.result
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.int
                    ?.toLong()

            assertEquals(case.toString(), expected, workoutPaceSeconds(meters, case.args[1].jsonPrimitive.double))
        }
    }

    /** O `JSON.stringify` do gerador tira os campos `undefined`: ausente e nulo são a mesma coisa. */
    private fun JsonObject.textOrNull(key: String): String? = get(key)?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.objects(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }
}
