package app.braid.mobile.domain.agentrun

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agentruns.AgentRunDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun `a status the app does not know reads as finished, not as a crash`() {
        assertFalse(AgentRunStatus.fromCode("novo").active)
        assertTrue(AgentRunStatus.fromCode("running").active)
    }
}
