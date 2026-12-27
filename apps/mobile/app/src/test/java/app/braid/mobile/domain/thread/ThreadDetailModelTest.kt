package app.braid.mobile.domain.thread

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.data.threads.ThreadDetailDto
import app.braid.mobile.data.threads.toDomain
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * O trecho de uma linha de cada execução conferido contra a função do web (`lib/threads/thread-detail.ts`, fixture
 * `thread-detail-model`), e o caminho de cada link para a conversa. As escolhas da situação são três fixas, em `ThreadModelTest`.
 */
class ThreadDetailModelTest {
    private val model = Fixtures.json("thread-detail-model").jsonObject

    private fun JsonObject.text(key: String): String? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.content

    @Test
    fun `a local thread says which program of the computer answered`() {
        val detail = BraidJson.decodeFromString(ThreadDetailDto.serializer(), Fixtures.text("thread-detail-local")).toDomain()

        assertEquals(LocalResponder("opencode", "openai/gpt-x"), detail.thread.local)
    }

    @Test
    fun `the excerpt of a run is one line, the same the web writes`() {
        model.getValue("excerpts").jsonArray.map { it.jsonObject }.forEach { case ->
            val run = BraidJson.decodeFromString(AgentRunDto.serializer(), case.getValue("run").toString()).toDomain()
            assertEquals(run.id, case.text("excerpt"), runExcerpt(run))
        }
    }

    @Test
    fun `the question of the agent is on the waiting run, and the notice asks it of the last one`() {
        val detail = BraidJson.decodeFromString(ThreadDetailDto.serializer(), Fixtures.text("thread-detail-awaiting")).toDomain()

        assertEquals("Treino de pernas ou de costas?", awaitingQuestion(detail))
        val running = detail.copy(thread = detail.thread.copy(status = null))
        assertNull("only a thread waiting for the answer has the notice", awaitingQuestion(running))
    }

    @Test
    fun `the link of a waiting run only offers to reply when the agent asked something, else it waits for approval`() {
        val detail = BraidJson.decodeFromString(ThreadDetailDto.serializer(), Fixtures.text("thread-detail-awaiting")).toDomain()
        val asked = detail.runs.last()
        val approval = asked.copy(meta = asked.meta.copy(askUser = null))

        assertEquals("Responder na conversa", conversationLabel(asked))
        assertEquals("Ver o pedido de aprovação na conversa", conversationLabel(approval))
        assertEquals("Abrir na conversa", conversationLabel(approval.copy(status = AgentRunStatus.Succeeded)))
    }

    @Test
    fun `a chat thread opens the chat on the moment of the run, the others the reading, and Responder takes the focus`() {
        assertEquals(ConversationTarget.Chat("t1", "r1", focus = false), conversationTarget("chat", "t1", "r1", reply = false))
        assertEquals(ConversationTarget.Chat("t1", "r2", focus = true), conversationTarget("chat", "t1", "r2", reply = true))
        assertEquals(ConversationTarget.Chat("t1", null, focus = false), conversationTarget("chat", "t1", null, reply = false))
        assertEquals(ConversationTarget.Reading("t1", "r1"), conversationTarget("routine", "t1", "r1", reply = false))
        assertEquals(ConversationTarget.Reading("t1", null), conversationTarget("local", "t1", null, reply = true))
    }
}
