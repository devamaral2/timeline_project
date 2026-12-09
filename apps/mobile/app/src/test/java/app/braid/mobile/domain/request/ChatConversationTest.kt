package app.braid.mobile.domain.request

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/** A prévia da conversa do detalhe da tarefa `chat`, conferida contra `chatConversationOf` e `momentOfDay` do web. */
class ChatConversationTest {
    private val fixture = Fixtures.json("chat-conversation-text").jsonObject
    private val now = Instant.parse(fixture.getValue("now").jsonPrimitive.content)

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun list(name: String): List<JsonObject> = (fixture.getValue(name) as JsonArray).map { it.jsonObject }

    @Test
    fun `the conversation view of every request matches the web's`() {
        val cases = list("cases")
        assertEquals(8, cases.size)
        for (case in cases) {
            val name = case.getValue("name").jsonPrimitive.content
            val request = BraidJson.decodeFromJsonElement(RequestDto.serializer(), case.getValue("request")).toDomain()
            val expected = case.getValue("view").jsonObject
            val view = chatConversationOf(request)

            assertEquals(name, expected.text("turnCount").toInt(), view.turnCount)
            assertEquals(name, expected.text("firstText"), view.firstText)
            assertEquals(name, Instant.parse(expected.text("firstAt")), view.firstAt)
            val lastAt = expected["lastAt"]?.jsonPrimitive?.takeIf { it.isString }?.content
            assertEquals(name, lastAt?.let(Instant::parse), view.lastAt)
            assertEquals(name, expected["progress"]?.jsonPrimitive?.content, view.progress)
            val models =
                (case.getValue("models") as JsonArray).map { it.jsonObject }.map {
                    Triple(it.text("provider"), it.text("model"), it.text("hermes").toBoolean())
                }
            assertEquals(name, models, modelsOf(request).map { Triple(it.provider.code, it.model, it.hermes) })
            val agents = (case.getValue("agents") as JsonArray).map { it.jsonPrimitive.content }
            assertEquals(name, agents, agentLabelsOf(request.turns))
        }
    }

    @Test
    fun `the hour of a moment is only the hour today and carries the day otherwise`() {
        val moments = list("moments")
        assertEquals(5, moments.size)
        for (moment in moments) {
            assertEquals(
                moment.getValue("label").jsonPrimitive.content,
                momentOfDay(Instant.parse(moment.getValue("instant").jsonPrimitive.content), now),
            )
        }
    }

    @Test
    fun `the turns of the request are read in order`() {
        val request = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text("request-chat-done")).toDomain()

        assertEquals(listOf("m1", "m2"), request.turns.map { it.id })
        assertEquals("monte meus treinos da semana", request.turns.first().text)
        assertEquals(Instant.parse("2026-09-14T15:04:00.000Z"), request.turns.last().finishedAt)
    }

    @Test
    fun `an open turn has no end and the running conversation shows its step`() {
        val request = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text("request-chat-running")).toDomain()
        val view = chatConversationOf(request)

        assertNull(request.turns.last().finishedAt)
        assertNull(view.lastAt)
        assertEquals("Editando a tarefa de quinta", view.progress)
    }
}
