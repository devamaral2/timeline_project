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
import org.junit.Assert.assertNull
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
    fun `the groups are the four situations, in the screen's order, the one that waits for the person first`() {
        assertEquals(
            listOf("Aguardando revisão", "Reservadas", "Rotinas", "Finalizadas"),
            ThreadGroup.entries.map { it.title },
        )
        assertEquals(
            listOf(ThreadSituation.AwaitingReview, ThreadSituation.Reserved, ThreadSituation.Routines, ThreadSituation.Finished),
            ThreadGroup.entries.map { it.situation },
        )
        // As threads sem marcação de antes (o deploy e a execução sem pedido) nascem em Aguardando revisão: não há mais Recentes.
        assertEquals(
            mapOf(
                ThreadGroup.AwaitingReview to listOf("thread-conversa", "run-deploy", "thread-recente"),
                ThreadGroup.Reserved to listOf("thread-guardada"),
                ThreadGroup.Routines to listOf("routine-1", "routine-vazia"),
                ThreadGroup.Finished to listOf("thread-pronta"),
            ),
            groupThreads(threads).mapValues { (_, group) -> group.map { it.id } },
        )
    }

    @Test
    fun `the names of the situations are the ones of the menu and of the groups`() {
        assertEquals(
            listOf("Aguardando revisão", "Reservadas", "Rotinas", "Finalizadas"),
            ThreadSituation.entries.map { it.label },
        )
        // O menu do detalhe oferece só as três que a pessoa escolhe: Rotinas é do servidor.
        assertEquals(
            listOf(ThreadSituation.AwaitingReview, ThreadSituation.Reserved, ThreadSituation.Finished),
            CHOOSABLE_SITUATIONS,
        )
    }

    private val scheduled =
        BraidJson
            .decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-schedule-list"))
            .toDomain()
            .items
            .associateBy { it.id }

    @Test
    fun `the swipe of every situation, with and without schedule, is the one the web computes`() {
        val cases =
            Fixtures
                .json("thread-situation-model")
                .jsonObject
                .getValue("swipe")
                .jsonArray
                .map { it.jsonObject }
        // As quatro situações, cada uma com e sem agendamento: nenhuma combinação fica de fora da conferência.
        assertEquals(ThreadSituation.entries.size * 2, cases.size)
        cases.forEach { web ->
            val situation = ThreadSituation.fromCode(web.text("situation"))
            val thread =
                threads.first().copy(
                    situation = situation,
                    schedule = if (web.flag("scheduled")) ThreadSchedule(ThreadScheduleMode.Repeat, null) else null,
                )
            val label = "${web.text("situation")} scheduled=${web.flag("scheduled")}"
            // Rotinas sem agendamento não existe no servidor: o web só olha o agendamento e deixaria deslizar, o app (que também
            // trata Rotinas como agendada, para o dado que chega sem ele) não, e o servidor recusaria a troca (409).
            val unscheduledRoutine = situation == ThreadSituation.Routines && !web.flag("scheduled")
            assertEquals(label, if (unscheduledRoutine) null else web.text("right"), swipeTarget(thread, SwipeDirection.Right)?.code)
            assertEquals(label, if (unscheduledRoutine) null else web.text("left"), swipeTarget(thread, SwipeDirection.Left)?.code)
        }
    }

    @Test
    fun `swiping right finishes the thread, and in Finalizadas takes it back to review`() {
        assertEquals(ThreadSituation.Finished, swipeTarget(threads.single { it.id == "thread-conversa" }, SwipeDirection.Right))
        assertEquals(ThreadSituation.Finished, swipeTarget(threads.single { it.id == "thread-guardada" }, SwipeDirection.Right))
        assertEquals(ThreadSituation.AwaitingReview, swipeTarget(threads.single { it.id == "thread-pronta" }, SwipeDirection.Right))
    }

    @Test
    fun `swiping left reserves the thread, and in Reservadas takes it back to review`() {
        assertEquals(ThreadSituation.Reserved, swipeTarget(threads.single { it.id == "thread-conversa" }, SwipeDirection.Left))
        assertEquals(ThreadSituation.Reserved, swipeTarget(threads.single { it.id == "thread-pronta" }, SwipeDirection.Left))
        assertEquals(ThreadSituation.AwaitingReview, swipeTarget(threads.single { it.id == "thread-guardada" }, SwipeDirection.Left))
    }

    @Test
    fun `a routine and a task scheduled for once do not swipe, in either direction`() {
        listOf("routine-diaria", "routine-cron", "agendada-voos").forEach { id ->
            val thread = scheduled.getValue(id)
            assertFalse(id, canChangeSituation(thread))
            assertNull(id, swipeTarget(thread, SwipeDirection.Right))
            assertNull(id, swipeTarget(thread, SwipeDirection.Left))
        }
        // O dado que chega em Rotinas sem o agendamento também não desliza: o servidor o recusaria.
        listOf("routine-1", "routine-vazia").forEach { id ->
            assertNull(id, swipeTarget(threads.single { it.id == id }, SwipeDirection.Right))
            assertNull(id, swipeTarget(threads.single { it.id == id }, SwipeDirection.Left))
        }
    }

    @Test
    fun `a routine that was cancelled is an ordinary thread in Finalizadas and swipes again`() {
        val cancelled = scheduled.getValue("routine-cancelada")

        assertTrue(canChangeSituation(cancelled))
        assertEquals(ThreadSituation.AwaitingReview, swipeTarget(cancelled, SwipeDirection.Right))
        assertEquals(ThreadSituation.Reserved, swipeTarget(cancelled, SwipeDirection.Left))
    }

    @Test
    fun `the task scheduled for once that has not fired says Agendada, the other threads do not`() {
        assertTrue(isAwaitingFirstFire(scheduled.getValue("agendada-voos")))
        assertFalse(isAwaitingFirstFire(scheduled.getValue("routine-cron")))
        assertFalse(isAwaitingFirstFire(scheduled.getValue("routine-diaria")))
        assertFalse(isAwaitingFirstFire(scheduled.getValue("thread-comum")))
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
    fun `the strip of threads in progress is the one the web reads from the status of the last run`() {
        val statusThreads = BraidJson.decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-status-list")).toDomain().items
        val web = Fixtures.json("threads-status-model").jsonArray.map { it.jsonObject }
        assertEquals(
            web.filter { it.flag("active") }.map { it.text("id") },
            activeThreads(statusThreads).map { it.id },
        )
    }

    @Test
    fun `a situation the app does not know waits for review, as the server reads the old row`() {
        assertEquals(ThreadSituation.AwaitingReview, ThreadSituation.fromCode("novo"))
        assertEquals(ThreadSituation.AwaitingReview, ThreadSituation.fromCode(null))
        assertEquals(ThreadSituation.Reserved, ThreadSituation.fromCode("reserved"))
    }
}
