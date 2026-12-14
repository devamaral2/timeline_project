package app.braid.mobile.domain.agentrun

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** O nome, o tipo, o estado e a duração de uma execução conferidos contra as funções do web (`run-extras`, `run-kinds`, `run-list`). */
class AgentRunModelTest {
    private val runs =
        BraidJson
            .decodeFromString(ListSerializer(AgentRunDto.serializer()), Fixtures.text("agent-runs-list"))
            .map(AgentRunDto::toDomain)
    private val expected = Fixtures.json("agent-runs-model").jsonArray.map { it.jsonObject }

    private fun JsonObject.text(key: String): String? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.flag(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    @Test
    fun `the title, the kind, the status and the duration are the web's, run by run`() {
        assertEquals(expected.map { it.text("id") }, runs.map { it.id })
        expected.zip(runs).forEach { (web, run) ->
            assertEquals(web.text("id"), web.text("title"), runTitle(run))
            assertEquals(web.text("id"), web.text("kindLabel"), runKindLabel(run.kind))
            assertEquals(web.text("id"), web.text("statusName"), run.status.label)
            assertEquals(web.text("id"), web.text("phase"), run.phase)
            assertEquals(web.text("id"), web.text("duration"), runDuration(run))
            assertEquals(web.text("id"), web.text("scheduledTaskId"), run.meta.scheduledTaskId)
            assertEquals(web.text("id"), web["attempt"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.int, run.meta.attempt)
        }
    }

    @Test
    fun `the icon of every kind is the web's, and a kind the app does not know draws the agent`() {
        val icons = Fixtures.json("agent-run-kind-icons").jsonArray.map { it.jsonObject }
        assertTrue(icons.size > 10)
        icons.forEach { web ->
            assertEquals(web.text("kind"), web.text("icon"), runKindIcon(web.text("kind").orEmpty()))
        }
    }

    @Test
    fun `a run that is queued or running is active, and the others are finished`() {
        assertEquals(
            mapOf(
                "run-deploy" to true,
                "run-queued" to true,
                "run-scheduled" to false,
                "run-chat" to false,
                "run-future" to false,
            ),
            runs.associate { it.id to it.status.active },
        )
    }

    @Test
    fun `each of the six statuses reads as the web's does, names and icon and tone and open and active (ADR 0046)`() {
        val statusRuns =
            BraidJson
                .decodeFromString(ListSerializer(AgentRunDto.serializer()), Fixtures.text("agent-runs-status-list"))
                .map(AgentRunDto::toDomain)
        val web = Fixtures.json("agent-runs-status-model").jsonArray.map { it.jsonObject }
        assertEquals(AgentRunStatus.entries.map { it.code }, web.map { it.text("status") })
        assertEquals(web.map { it.text("id") }, statusRuns.map { it.id })
        web.zip(statusRuns).forEach { (expected, run) ->
            val id = expected.text("id")
            assertEquals(id, expected.text("name"), run.status.label)
            assertEquals(id, expected.text("longName"), run.status.longLabel)
            assertEquals(id, expected.flag("open"), run.status.active)
            assertEquals(id, expected.flag("active"), run.status.ongoing)
            assertEquals(id, expected.text("icon"), run.status.icon)
            assertEquals(id, expected.text("tone"), run.status.tone)
        }
    }

    @Test
    fun `a run waiting for the answer is not open for the worker but is still on the strip`() {
        val waiting = AgentRunStatus.fromCode("awaiting_user")
        assertEquals(AgentRunStatus.AwaitingUser, waiting)
        assertFalse("nothing to poll: the person answers", waiting.active)
        assertTrue(waiting.ongoing)
        assertEquals("Aguardando resposta", waiting.label)
        assertEquals("Aguardando resposta do usuário", waiting.longLabel)
    }

    @Test
    fun `the situation selector offers the web's three options, in its order and with its names (spec 364, 372)`() {
        val model = Fixtures.json("run-situation-model").jsonObject
        val web = model.getValue("options").jsonArray.map { it.jsonObject }

        assertEquals(web.map { it.text("situation") }, RUN_SITUATIONS.map { it.code })
        assertEquals(web.map { it.text("name") }, RUN_SITUATIONS.map(::runSituationName))
        assertEquals(listOf("Para revisar", "Reservadas", "Revisadas"), RUN_SITUATIONS.map(::runSituationName))
    }

    @Test
    fun `only the kinds the web reviews have a situation, and never while the worker still drives the run`() {
        expected.zip(runs).forEach { (web, run) ->
            assertEquals(web.text("id"), web.flag("reviewable"), runKindReviewable(run.kind))
        }
        assertFalse(runKindReviewable("save-content"))
        assertFalse(runKindReviewable("local-chat-turn"))
        val finishedChat = runs.single { it.id == "run-chat" }
        assertTrue(hasSituation(finishedChat))
        assertFalse("in the queue or running", hasSituation(runs.single { it.id == "run-queued" }))
        assertFalse("in the queue or running", hasSituation(runs.single { it.id == "run-deploy" }))
    }

    @Test
    fun `a finished run reads the situation the server sent, and Revisadas when it sent none or one the app does not know`() {
        val chat = runs.single { it.id == "run-chat" }

        assertEquals(TaskSituation.Reviewed, runSituationOf(chat))
        assertEquals(TaskSituation.ToReview, runSituationOf(chat.copy(meta = chat.meta.copy(situation = TaskSituation.ToReview))))
        assertEquals(TaskSituation.Bookmarked, runSituationOf(chat.copy(meta = chat.meta.copy(situation = TaskSituation.Bookmarked))))
        assertEquals(TaskSituation.Reviewed, runSituationOf(chat.copy(meta = chat.meta.copy(situation = TaskSituation.Unknown))))
        assertNull(runSituationOf(runs.single { it.id == "run-queued" }))
    }

    @Test
    fun `a status the app does not know reads as finished, not as a crash`() {
        assertFalse(AgentRunStatus.fromCode("novo").active)
        assertTrue(AgentRunStatus.fromCode("running").active)
    }
}
