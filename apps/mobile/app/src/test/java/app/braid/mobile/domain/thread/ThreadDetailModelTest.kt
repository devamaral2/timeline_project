package app.braid.mobile.domain.thread

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.data.threads.ThreadDetailDto
import app.braid.mobile.data.threads.toDomain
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
 * As escolhas da situação, o valor de cada situação no seletor e o trecho de uma linha de cada execução conferidos contra as
 * funções do web (`lib/threads/thread-detail.ts`, fixture `thread-detail-model`), e o caminho de cada link para a conversa.
 */
class ThreadDetailModelTest {
    private val model = Fixtures.json("thread-detail-model").jsonObject

    private fun JsonObject.text(key: String): String? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.content

    @Test
    fun `the situation choices are the web's for each kind, the last one clears`() {
        model.getValue("choices").jsonArray.map { it.jsonObject }.forEach { case ->
            val kind = case.text("kind")!!
            val web = case.getValue("options").jsonArray.map { it.jsonObject }
            val options = situationChoices(kind)
            assertEquals(kind, web.map { it.text("value") }, options.map { it.choice.code })
            assertEquals(kind, web.map { it.text("label") }, options.map { it.label })
            assertEquals(kind, web.map { it.text("current") }, options.map { it.current })
        }
    }

    @Test
    fun `no situation, and a routine in Rotinas, are the same choice, as the web says`() {
        model.getValue("of").jsonArray.map { it.jsonObject }.forEach { case ->
            val situation = ThreadSituation.fromCode(case.text("situation"))
            assertEquals("$case", case.text("choice"), situationChoiceOf(situation).code)
        }
        assertNull(SituationChoice.None.situation)
        assertEquals(ThreadSituation.Reserved, SituationChoice.Reserved.situation)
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
    fun `a chat thread opens the chat on the moment of the run, the others the reading, and Responder takes the focus`() {
        assertEquals(ConversationTarget.Chat("t1", "r1", focus = false), conversationTarget("chat", "t1", "r1", reply = false))
        assertEquals(ConversationTarget.Chat("t1", "r2", focus = true), conversationTarget("chat", "t1", "r2", reply = true))
        assertEquals(ConversationTarget.Chat("t1", null, focus = false), conversationTarget("chat", "t1", null, reply = false))
        assertEquals(ConversationTarget.Reading("t1", "r1"), conversationTarget("routine", "t1", "r1", reply = false))
        assertEquals(ConversationTarget.Reading("t1", null), conversationTarget("local", "t1", null, reply = true))
    }
}
