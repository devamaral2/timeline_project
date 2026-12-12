package app.braid.mobile.domain.request

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Os turnos da conversa como o chat os lê ao abri-la pelo detalhe (par de `turnsOf` e `turnView` do `use-agent-chat` do web). */
class ChatTurnsTest {
    private fun request(name: String): AgentRequest = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text(name)).toDomain()

    @Test
    fun `a turn carries what it did, the route, the status, the answer and the trace`() {
        val turns = request("chat-open-steps").turns

        assertEquals(listOf("t1", "t2"), turns.map { it.id })
        assertEquals(RequestRoute.Steps, turns[0].route)
        assertEquals(TaskStatus.Completed, turns[0].status)
        assertEquals("Criei os três treinos.", turns[0].message)
        assertEquals(1, turns[0].trace?.entries?.size)
    }

    @Test
    fun `a turn of the old hermes route opens as the default assistant, with no route of its own`() {
        val turns = request("chat-open-legacy-hermes").turns

        assertEquals(listOf("t1", "t2"), turns.map { it.id })
        assertEquals(listOf(RequestRoute.Steps, RequestRoute.Steps), turns.map { it.route })
        assertEquals(RequestRoute.Steps, RequestRoute.fromCode("hermes"))
    }

    @Test
    fun `an open turn and a failed turn keep their progress and error code`() {
        val running = request("chat-open-running").turns.last()
        val failed = request("chat-open-failed").turns.single()

        assertEquals(TaskStatus.Running, running.status)
        assertEquals("Editando a tarefa de quinta", running.progress)
        assertNull(running.finishedAt)
        assertEquals("limit_reached", failed.errorCode)
    }

    @Test
    fun `the turns of a conversation come in order, and a request without turns is one turn`() {
        val conversation = request("chat-open-steps")
        assertEquals(conversation.turns, conversation.conversationTurns())

        val bare = BraidJson.decodeFromJsonElement(RequestDto.serializer(), bareRequest()).toDomain()
        val only = bare.conversationTurns().single()
        assertEquals(bare.id, only.id)
        assertEquals("oi", only.text)
        assertEquals(bare.updatedAt, only.finishedAt)
    }

    @Test
    fun `a bare request that is still open has no end`() {
        val open = BraidJson.decodeFromJsonElement(RequestDto.serializer(), bareRequest(status = "running")).toDomain()

        assertNull(open.conversationTurns().single().finishedAt)
    }

    @Test
    fun `a turn as a request keeps the identity of the conversation and takes what the turn did`() {
        val conversation = request("chat-open-steps")
        val first = conversation.turns.first()

        val view = conversation.asTurn(first)

        assertEquals(conversation.id, view.id)
        assertEquals(conversation.title, view.title)
        assertEquals(first.message, view.message)
        assertEquals(first.route, view.route)
        assertEquals(first.trace?.entries, view.entries)
        assertTrue(view.turns.isEmpty())
    }

    private fun bareRequest(status: String = "completed") =
        Fixtures.json("request-chat").jsonObject.let { base ->
            JsonObject(
                base +
                    mapOf(
                        "id" to JsonPrimitive("chat-bare"),
                        "status" to JsonPrimitive(status),
                        "text" to JsonPrimitive("oi"),
                        "turns" to JsonArray(emptyList()),
                    ),
            )
        }
}
