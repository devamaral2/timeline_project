package app.braid.mobile.domain.thread

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.threads.ThreadPageDto
import app.braid.mobile.data.threads.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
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
