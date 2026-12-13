package app.braid.mobile.domain.thread

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.threads.ThreadPageDto
import app.braid.mobile.data.threads.toDomain
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** O título, o grupo, a contagem e o status de cada thread conferidos contra as funções do web (`thread-groups`, `run-list`). */
class ThreadModelTest {
    private val threads = BraidJson.decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-list")).toDomain().items
    private val expected = Fixtures.json("threads-model").jsonArray.map { it.jsonObject }

    private fun JsonObject.text(key: String): String? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.flag(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    private fun ThreadGroup.webId() =
        when (this) {
            ThreadGroup.AwaitingReview -> "awaiting_review"
            ThreadGroup.Routines -> "routines"
            ThreadGroup.Reserved -> "reserved"
            ThreadGroup.Finished -> "finished"
            ThreadGroup.Recent -> "recent"
        }

    @Test
    fun `the title, the group, the run count and the status name are the web's, thread by thread`() {
        assertEquals(expected.map { it.text("id") }, threads.map { it.id })
        expected.zip(threads).forEach { (web, thread) ->
            assertEquals(web.text("id"), web.text("title"), threadTitle(thread))
            assertEquals(web.text("id"), web.text("group"), groupOf(thread).webId())
            assertEquals(web.text("id"), web.text("runCountLabel"), runCountLabel(thread.runCount))
            assertEquals(web.text("id"), web.text("statusName"), thread.status?.label)
        }
    }

    @Test
    fun `the groups come in the screen's order, the one that waits for the person first`() {
        assertEquals(
            listOf("Aguardando revisão", "Rotinas", "Reservados", "Finalizadas", "Recentes"),
            ThreadGroup.entries.map { it.title },
        )
        assertEquals(
            mapOf(
                ThreadGroup.AwaitingReview to listOf("thread-conversa"),
                ThreadGroup.Routines to listOf("routine-1", "routine-vazia"),
                ThreadGroup.Reserved to listOf("thread-guardada"),
                ThreadGroup.Finished to listOf("thread-pronta"),
                ThreadGroup.Recent to listOf("run-deploy", "thread-recente"),
            ),
            groupThreads(threads).mapValues { (_, group) -> group.map { it.id } },
        )
    }

    @Test
    fun `a thread runs while its last run has not finished`() {
        assertEquals(listOf("run-deploy"), threads.filter(::isThreadRunning).map { it.id })
    }

    @Test
    fun `a thread waiting for the answer is on the strip but is not re-read, thread by thread as the web says`() {
        val statusThreads = BraidJson.decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-status-list")).toDomain().items
        val web = Fixtures.json("threads-status-model").jsonArray.map { it.jsonObject }
        assertEquals(web.map { it.text("id") }, statusThreads.map { it.id })
        web.zip(statusThreads).forEach { (expected, thread) ->
            val id = expected.text("id")
            assertEquals(id, expected.flag("active"), isThreadActive(thread))
            assertEquals(id, expected.flag("running"), isThreadRunning(thread))
            assertEquals(id, expected.flag("awaitsReply"), awaitsReply(thread))
            assertEquals(id, expected.text("statusName"), thread.status?.label)
        }
        val waiting = statusThreads.single { it.status == AgentRunStatus.AwaitingUser }
        assertTrue(isThreadActive(waiting))
        assertFalse(isThreadRunning(waiting))
    }

    @Test
    fun `the situation choices, the one a situation shows and the one shown while it is cleared are the web's, and so is the strip`() {
        val web = Fixtures.json("thread-situation-model").jsonObject
        web.getValue("choices").jsonArray.map { it.jsonObject }.forEach { entry ->
            val kind = entry.text("kind")!!
            val options = entry.getValue("options").jsonArray.map { it.jsonObject }
            assertEquals(kind, options.map { it.text("value") }, situationChoices(kind).map { it.choice.code })
            assertEquals(kind, options.map { it.text("label") }, situationChoices(kind).map { it.label })
            assertEquals(kind, options.map { it.text("current") }, situationChoices(kind).map { it.current })
        }
        web.getValue("choiceOf").jsonArray.map { it.jsonObject }.forEach { entry ->
            assertEquals(entry.text("choice"), situationChoiceOf(ThreadSituation.fromCode(entry.text("situation"))).code)
        }
        web.getValue("shown").jsonArray.map { it.jsonObject }.forEach { entry ->
            val kind = entry.text("kind")!!
            assertEquals(
                "$kind ${entry.text("situation")}",
                entry.text("shown"),
                shownSituation(kind, ThreadSituation.fromCode(entry.text("situation")))?.code,
            )
        }
        val statusThreads = BraidJson.decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-status-list")).toDomain().items
        assertEquals(
            web.getValue("inProgress").jsonArray.map { it.jsonPrimitive.content },
            activeThreads(statusThreads).map { it.id },
        )
    }

    @Test
    fun `only a decision can be cleared, and a routine keeps being a routine`() {
        val byId = threads.associateBy { it.id }
        assertTrue(canClear(byId.getValue("thread-conversa")))
        assertFalse("nothing to clear on an ordinary thread", canClear(byId.getValue("run-deploy")))
        assertFalse("a routine in Rotinas has nothing the person decided", canClear(byId.getValue("routine-1")))
    }

    @Test
    fun `a situation the app does not know is no decision`() {
        assertEquals(null, ThreadSituation.fromCode("novo"))
        assertEquals(ThreadSituation.Reserved, ThreadSituation.fromCode("reserved"))
    }
}
