package app.braid.mobile.domain.deploy

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.deploy.DeployLogChunkDto
import app.braid.mobile.data.deploy.toDomain
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** As regras puras do log da etapa (`ansi.ts` e `deploy-log-model.ts` do web), conferidas contra o que a função TS devolveu. */
class DeployLogModelTest {
    private fun chunks(json: JsonElement): List<DeployLogChunk> =
        json.jsonArray.map { BraidJson.decodeFromJsonElement(DeployLogChunkDto.serializer(), it).toDomain() }

    /** A linha como a fixture a grava: `cut` ausente nas linhas normais (o padrão do Kotlin é falso). */
    private fun expectedLines(json: JsonElement): List<DeployLogLine> =
        json.jsonArray.map { line ->
            val fields = line.jsonObject
            DeployLogLine(
                time =
                    fields
                        .getValue("time")
                        .takeUnless { it is JsonNull }
                        ?.jsonPrimitive
                        ?.content,
                segments =
                    fields.getValue("segments").jsonArray.map {
                        DeployLogSegment(
                            it.jsonObject
                                .getValue("text")
                                .jsonPrimitive.content,
                            DeployLogTone.fromCode(
                                it.jsonObject
                                    .getValue("tone")
                                    .jsonPrimitive.content,
                            ),
                        )
                    },
                cut = fields["cut"]?.jsonPrimitive?.boolean ?: false,
            )
        }

    private fun step(
        state: String,
        remark: String? = null,
        logBytes: Long = 0,
    ) = DeployStep(
        id = "s",
        name = "s",
        state = DeployStepState.fromCode(state),
        light = false,
        startedAt = null,
        finishedAt = null,
        remark = remark,
        logBytes = logBytes,
    )

    private fun stepOf(arg: JsonElement): DeployStep {
        val fields = arg.jsonObject
        return step(
            state = fields.getValue("state").jsonPrimitive.content,
            remark = fields["note"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content,
            logBytes = fields["logBytes"]?.jsonPrimitive?.content?.toLong() ?: 0,
        )
    }

    @Test
    fun `the lines of every named log are the lines the web function produced, in the timeline time zone`() {
        val named =
            Fixtures
                .json("deploy-log-model")
                .jsonObject
                .getValue("deployLogLines")
                .jsonArray
        val names =
            named.map {
                it.jsonObject
                    .getValue("name")
                    .jsonPrimitive.content
            }
        for (scenario in named) {
            val name =
                scenario.jsonObject
                    .getValue("name")
                    .jsonPrimitive.content
            val input = chunks(scenario.jsonObject.getValue("args").jsonArray[0])
            val expected = expectedLines(scenario.jsonObject.getValue("result"))
            assertEquals(name, expected, deployLogLines(input, ::formatTime))
        }
        // O que a fixture cobre: se o gerador perder um cenário, o teste deixa de provar aquela regra.
        for (required in listOf(
            "colors",
            "extended",
            "stripped",
            "escBeforeControl",
            "carriage",
            "twoChunks",
            "colorCarries",
            "midLine",
            "splitEscape",
            "cut",
            "onlyTail",
        )) {
            assertTrue("a fixture perdeu o cenário $required", required in names)
        }
        assertEquals(
            "10:01",
            expectedLines(
                named
                    .first {
                        it.jsonObject
                            .getValue("name")
                            .jsonPrimitive.content == "plain"
                    }.jsonObject
                    .getValue("result"),
            )[0].time,
        )
    }

    @Test
    fun `the cut line has no time, is dim and restarts the terminal`() {
        val named =
            Fixtures
                .json("deploy-log-model")
                .jsonObject
                .getValue("deployLogLines")
                .jsonArray
        val result =
            named
                .first {
                    it.jsonObject
                        .getValue("name")
                        .jsonPrimitive.content == "cut"
                }.jsonObject
                .getValue("result")
        val cutLine = expectedLines(result).single { it.cut }
        assertNull(cutLine.time)
        assertEquals(listOf(DeployLogSegment(DEPLOY_LOG_CUT_MARK, DeployLogTone.Dim)), cutLine.segments)
    }

    @Test
    fun `the empty message follows the step state and the remark like the web`() {
        val cases = fixtureCases("deploy-log-model", "deployLogEmptyMessage")
        for (case in cases) {
            assertEquals(case.toString(), case.resultString, deployLogEmptyMessage(stepOf(case.args[0])))
        }
        assertEquals(DEPLOY_LOG_NOT_STARTED_TEXT, deployLogEmptyMessage(step("pending")))
        assertEquals("a extensão não mudou", deployLogEmptyMessage(step("skipped", remark = "a extensão não mudou")))
        assertEquals("an empty remark is no remark", DEPLOY_LOG_SKIPPED_TEXT, deployLogEmptyMessage(step("skipped", remark = "")))
    }

    @Test
    fun `Ao vivo shows only while the step runs and the last read has not said it stopped`() {
        for (case in fixtureCases("deploy-log-model", "isDeployLogLive")) {
            val says =
                case.args[1]
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.boolean
            assertEquals(case.toString(), case.resultBoolean, isDeployLogLive(stepOf(case.args[0]), says))
        }
    }

    @Test
    fun `it keeps reading while the step runs or until the declared bytes are read, like the web`() {
        for (case in fixtureCases("deploy-log-model", "keepsReadingDeployLog")) {
            val log = case.args[1].jsonObject
            val state =
                DeployLogState(
                    nextOffset =
                        log
                            .getValue("nextOffset")
                            .jsonPrimitive.content
                            .toLong(),
                )
            assertEquals(
                case.toString(),
                case.resultBoolean,
                keepsReadingDeployLog(stepOf(case.args[0]), state, case.args[2].jsonPrimitive.boolean),
            )
        }
        // Removido pela retenção: nada mais a ler, nem com a etapa rodando (o campo `removed` entrou depois da fixture variar).
        val removed = DeployLogState(nextOffset = 10, removed = true)
        assertFalse(keepsReadingDeployLog(step("running", logBytes = 25), removed, true))
    }

    @Test
    fun `the body message is empty with text, says removed, and waits for a first good read`() {
        val live = DeployLogState()
        assertNull(deployLogMessage(step("passed"), live, loaded = true, failed = false, hasLines = true))
        assertEquals(
            DEPLOY_LOG_REMOVED_TEXT,
            deployLogMessage(step("passed"), DeployLogState(removed = true), loaded = true, failed = false, hasLines = false),
        )
        assertNull(
            "before the first read it does not say no log",
            deployLogMessage(step("running"), live, loaded = false, failed = false, hasLines = false),
        )
        assertNull(
            "a failed read does not say no log",
            deployLogMessage(step("running"), live, loaded = true, failed = true, hasLines = false),
        )
        assertEquals(DEPLOY_LOG_EMPTY_TEXT, deployLogMessage(step("running"), live, loaded = true, failed = false, hasLines = false))
        assertEquals(DEPLOY_LOG_NOT_STARTED_TEXT, deployLogMessage(step("pending"), live, loaded = false, failed = false, hasLines = false))
        assertEquals("Etapa pulada.", deployLogMessage(step("skipped"), live, loaded = false, failed = false, hasLines = false))
    }

    @Test
    fun `merging a read appends the new chunks, advances the offset and keeps cut and removed once seen`() {
        val chunk = DeployLogChunk(0, 3, "a\n", Instant.parse("2026-12-04T13:01:30Z"))
        val first = mergeDeployLog(DeployLogState(), DeployLogRead(listOf(chunk), 3, cut = true, running = true, removed = false))
        assertEquals(listOf(chunk), first.chunks)
        assertEquals(3L, first.nextOffset)
        assertTrue(first.cut)

        val second = mergeDeployLog(first, DeployLogRead(emptyList(), 3, cut = false, running = false, removed = true))
        assertEquals("an empty read keeps the chunks", listOf(chunk), second.chunks)
        assertTrue(second.cut)
        assertTrue(second.removed)
    }

    @Test
    fun `scrolling up turns follow off, the toggle flips it and jump to end turns it on`() {
        assertTrue("follow starts on", DeployLogFollow.INITIAL)
        assertFalse(DeployLogFollow.afterUserScroll(follow = true, deltaY = 12f, canScrollBackward = true))
        assertTrue("scrolling down keeps it", DeployLogFollow.afterUserScroll(follow = true, deltaY = -12f, canScrollBackward = true))
        assertTrue("nothing above to see", DeployLogFollow.afterUserScroll(follow = true, deltaY = 12f, canScrollBackward = false))
        assertFalse(
            "it stays off after scrolling down again",
            DeployLogFollow.afterUserScroll(follow = false, deltaY = -12f, canScrollBackward = true),
        )
        assertFalse(DeployLogFollow.afterToggle(true))
        assertTrue(DeployLogFollow.afterToggle(false))
        assertTrue(DeployLogFollow.afterJumpToEnd())
    }
}
