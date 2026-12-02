package app.braid.mobile.ui.tasks

import androidx.compose.ui.graphics.Color
import app.braid.mobile.core.designsystem.DarkAgentKindColors
import app.braid.mobile.core.designsystem.LightAgentKindColors
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.task.RowTagPartition
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.agentKindHue
import app.braid.mobile.domain.task.cardRunDurationLabel
import app.braid.mobile.domain.task.cardWhenCompactLabel
import app.braid.mobile.domain.task.visibleRowTags
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/**
 * As regras puras da Linha Pura contra as saídas do web (`card-text.ts` e `AGENT_KIND_HUE` em `packages/theme`): a
 * duração de execução, o quando compacto, a partição `+N` das tags e os matizes/cores dos dez tipos de agente.
 */
class TaskRowFixturesTest {
    private val fixture = Fixtures.json("task-row").jsonObject

    private fun card(case: JsonObject) =
        BraidJson
            .decodeFromJsonElement(TaskCardDto.serializer(), case.getValue("card"))
            .toDomain()

    private fun cases(name: String): JsonArray = fixture.getValue(name) as JsonArray

    private fun string(
        case: JsonObject,
        key: String,
    ): String = case.getValue(key).jsonPrimitive.content

    @Test
    fun `the run duration matches the web`() {
        for (entry in cases("runDurations")) {
            val case = entry.jsonObject
            val label =
                case
                    .getValue("label")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals(string(case, "name"), label, cardRunDurationLabel(card(case), Instant.parse(string(case, "now"))))
        }
    }

    @Test
    fun `the compact when matches the web`() {
        for (entry in cases("compactWhen")) {
            val case = entry.jsonObject
            assertEquals(
                string(case, "name"),
                string(case, "label"),
                cardWhenCompactLabel(card(case), Instant.parse(string(case, "now"))),
            )
        }
    }

    @Test
    fun `the tags keep one row and count the rest as the web does`() {
        for (entry in cases("tagPartitions")) {
            val case = entry.jsonObject
            val tags = case.getValue("tags").jsonArray.map { it.jsonPrimitive.content }
            val limit = case.getValue("limit").jsonPrimitive.int
            val expected =
                RowTagPartition(
                    visible = case.getValue("visible").jsonArray.map { it.jsonPrimitive.content },
                    hidden = case.getValue("hidden").jsonPrimitive.int,
                )
            assertEquals(string(case, "name"), expected, visibleRowTags(tags, limit))
        }
    }

    @Test
    fun `every agent kind keeps the hue of the theme package`() {
        for ((code, hue) in fixture.getValue("agentKindHue").jsonObject) {
            assertEquals(code, hue.jsonPrimitive.content.toFloat(), agentKindHue(TaskKind.fromCode(code)))
        }
    }

    @Test
    fun `the resolved agent kind colours match both themes`() {
        for ((mode, colors) in fixture.getValue("agentKindColors").jsonObject) {
            val palette = if (mode == "dark") DarkAgentKindColors.byName else LightAgentKindColors.byName
            val expected = colors.jsonObject
            assertEquals("$mode kinds", expected.keys, palette.keys)
            for ((code, literal) in expected) {
                val argb =
                    Color(
                        literal.jsonPrimitive.content
                            .removePrefix("0x")
                            .toLong(16)
                            .toInt(),
                    )
                assertEquals("$mode/$code", argb, palette.getValue(code))
            }
        }
    }
}
