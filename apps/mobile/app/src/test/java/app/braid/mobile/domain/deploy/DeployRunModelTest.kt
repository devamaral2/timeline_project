package app.braid.mobile.domain.deploy

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.deploy.DeployRunDto
import app.braid.mobile.data.deploy.DeploySessionDto
import app.braid.mobile.data.deploy.toDomain
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** As regras do detalhe da tarefa de deploy (`deploy-run-model.ts` do web), conferidas contra o que a função TS devolveu. */
class DeployRunModelTest {
    private fun run(json: JsonElement): DeployRun = BraidJson.decodeFromJsonElement(DeployRunDto.serializer(), json).toDomain()

    private fun session(json: JsonElement): DeploySession = BraidJson.decodeFromJsonElement(DeploySessionDto.serializer(), json).toDomain()

    private fun step(json: JsonElement): DeployStep {
        val wrapper =
            buildJsonObject {
                put("id", "s")
                put("title", "s")
                put("steps", JsonArray(listOf(json)))
            }
        return session(wrapper).steps.single()
    }

    private fun FixtureCase.instant(index: Int): Instant = Instant.parse(string(index))

    private fun JsonElement.textOrNull(): String? = if (this is JsonNull) null else jsonPrimitive.content

    @Test
    fun `the seven step words, the four session words and the four run words are the web words`() {
        for (case in fixtureCases("deploy-model", "deployStepStateLabel")) {
            assertEquals(case.toString(), case.resultString, DeployStepState.fromCode(case.string(0)).label)
        }
        for (case in fixtureCases("deploy-model", "deploySessionStateLabel")) {
            assertEquals(case.toString(), case.resultString, DeploySessionState.fromCode(case.string(0)).label)
        }
        for (case in fixtureCases("deploy-model", "deployRunStatusLabel")) {
            assertEquals(case.toString(), case.resultString, DeployRunStatus.fromCode(case.string(0)).label)
        }
    }

    @Test
    fun `a session state is read from its steps as the web reads it`() {
        val cases = fixtureCases("deploy-model", "deploySessionState")
        for (case in cases) {
            assertEquals(case.toString(), case.resultString, deploySessionState(session(case.args[0])).code)
        }
        assertEquals(setOf("failed", "running", "stopped", "passed", "pending"), cases.map { it.resultString }.toSet())
    }

    @Test
    fun `the open session and the picked step follow the same rule as the web`() {
        for (case in fixtureCases("deploy-model", "openSessionId")) {
            val sessions = case.args[0].jsonArray.map(::session)
            assertEquals(case.toString(), case.result.textOrNull(), openSessionId(sessions))
        }
        for (case in fixtureCases("deploy-model", "selectedStepId")) {
            assertEquals(case.toString(), case.result.textOrNull(), selectedStepId(session(case.args[0])))
        }
    }

    @Test
    fun `the counts of the run and of each session are the web counts`() {
        for (case in fixtureCases("deploy-model", "deployProgress")) {
            val progress = deployProgress(run(case.args[0]))
            val result = case.result.jsonObject
            assertEquals(case.toString(), result.getValue("done").jsonPrimitive.int, progress.done)
            assertEquals(case.toString(), result.getValue("total").jsonPrimitive.int, progress.total)
            assertEquals(case.toString(), result.getValue("label").jsonPrimitive.content, progress.label)
        }
        for (case in fixtureCases("deploy-model", "deploySessionProgress")) {
            val progress = deploySessionProgress(session(case.args[0]))
            assertEquals(
                case.toString(),
                case.result.jsonObject
                    .getValue("done")
                    .jsonPrimitive.int,
                progress.done,
            )
            assertEquals(
                case.toString(),
                case.result.jsonObject
                    .getValue("total")
                    .jsonPrimitive.int,
                progress.total,
            )
        }
    }

    @Test
    fun `durations are written and measured as the web does`() {
        for (case in fixtureCases("deploy-model", "deployDurationLabel")) {
            assertEquals(case.toString(), case.resultString, deployDurationLabel(case.args[0].jsonPrimitive.long))
        }
        for (case in fixtureCases("deploy-model", "deployStepDurationMs")) {
            assertEquals(case.toString(), case.result.durationOrNull(), deployStepDurationMs(step(case.args[0]), case.instant(1)))
        }
        for (case in fixtureCases("deploy-model", "deploySessionDurationMs")) {
            assertEquals(case.toString(), case.result.durationOrNull(), deploySessionDurationMs(session(case.args[0]), case.instant(1)))
        }
        for (case in fixtureCases("deploy-model", "deployRunElapsedMs")) {
            assertEquals(case.toString(), case.result.jsonPrimitive.long, deployRunElapsedMs(run(case.args[0]), case.instant(1)))
        }
    }

    private fun JsonElement.durationOrNull(): Long? = if (this is JsonNull) null else jsonPrimitive.long

    @Test
    fun `the run is running only while its snapshot says so`() {
        for (case in fixtureCases("deploy-model", "isDeployRunning")) {
            assertEquals(case.toString(), case.resultBoolean, isDeployRunning(run(case.args[0])))
        }
    }

    @Test
    fun `the facts, the started line and the failure are the web texts`() {
        for (case in fixtureCases("deploy-model", "deployRunFacts")) {
            val facts = deployRunFacts(run(case.args[0]))
            val result = case.result.jsonObject
            assertEquals(case.toString(), result.getValue("commit").jsonPrimitive.content, facts.commit)
            assertEquals(case.toString(), result.getValue("message").jsonPrimitive.content, facts.message)
            assertEquals(case.toString(), result.getValue("trigger").jsonPrimitive.content, facts.trigger)
            assertEquals(case.toString(), result.getValue("destination").jsonPrimitive.content, facts.destination)
            assertEquals(case.toString(), result.getValue("mobileTests").jsonPrimitive.content, facts.mobileTests)
        }
        val lines = fixtureCases("deploy-model", "deployStartedLine")
        for (case in lines) {
            assertEquals(case.toString(), case.resultString, deployStartedLine(run(case.args[0]), ::formatTime))
        }
        assertTrue(lines.any { it.resultString.endsWith("Nada foi implantado.") })
        for (case in fixtureCases("deploy-model", "deployFailure")) {
            val failure = deployFailure(run(case.args[0]))
            if (case.result is JsonNull) {
                assertNull(case.toString(), failure)
            } else {
                val result = case.result.jsonObject
                assertEquals(case.toString(), result.getValue("conclusion").textOrNull(), failure?.conclusion)
                assertEquals(case.toString(), result.getValue("stepName").textOrNull(), failure?.stepName)
                assertEquals(case.toString(), result.getValue("timerNotice").jsonPrimitive.content, failure?.timerNotice)
            }
        }
    }
}
