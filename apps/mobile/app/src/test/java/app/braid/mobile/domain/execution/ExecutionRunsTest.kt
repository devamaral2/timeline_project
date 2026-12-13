package app.braid.mobile.domain.execution

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A regra da gaveta de execução (S29a e S31b, spec 346) conferida contra as funções do web: as saídas de `executionRunsOf` (só a lista de pedidos), `shownRowCount` e
 * `drawerGrows` vêm de `scripts/mobile/fixtures/execution.ts`, geradas sobre as mesmas listas.
 */
class ExecutionRunsTest {
    private val rules = Fixtures.json("execution-rules").jsonObject

    private fun requests(name: String): List<AgentRequest> =
        BraidJson.decodeFromString(ListSerializer(RequestDto.serializer()), Fixtures.text(name)).map(RequestDto::toDomain)

    private fun modeOf(code: String) = ExecutionDrawerMode.fromCode(code)

    @Test
    fun `a conversation enters the drawer and opens the conversation, by its own id`() {
        val runs = executionRunsOf(requests("execution-requests-mixed"))

        assertEquals(listOf("conv-new", "chat-dup", "conv-local", "conv-queued"), runs.map { it.id })
        assertEquals("Treinos da semana", runs.first().name)
    }

    @Test
    fun `the final, failed and waiting turns and the plain and scheduled requests are not listed`() {
        val ids = executionRunsOf(requests("execution-requests-mixed")).map { it.id }.toSet()

        for (left in listOf("conv-done", "conv-failed", "conv-waiting", "req-plain", "cron-run-1")) {
            assertFalse("$left should stay out", left in ids)
        }
    }

    @Test
    fun `a local conversation in progress is listed like the others`() {
        val local = executionRunsOf(requests("execution-requests-mixed")).first { it.id == "conv-local" }

        assertEquals("No Claude Code", local.name)
    }

    @Test
    fun `the runs match the web, run by run`() {
        val case = rules.getValue("conversations").jsonObject
        val expected =
            case.getValue("runs").jsonArray.map {
                val run = it.jsonObject
                run.getValue("id").jsonPrimitive.content to run.getValue("name").jsonPrimitive.content
            }

        assertEquals(
            expected,
            executionRunsOf(requests(case.getValue("requests").jsonPrimitive.content)).map { it.id to it.name },
        )
        assertEquals(
            case.getValue("empty").jsonArray.map { it.jsonPrimitive.content },
            executionRunsOf(emptyList()).map { it.id },
        )
    }

    @Test
    fun `a conversation that finishes leaves the list on the next read`() {
        assertEquals(emptyList<String>(), executionRunsOf(requests("execution-requests-empty")).map { it.id })
    }

    @Test
    fun `the rows each height shows match the web`() {
        val shown = rules.getValue("shown").jsonArray
        assertTrue(shown.isNotEmpty())
        for (case in shown) {
            val item = case.jsonObject
            val mode = modeOf(item.getValue("mode").jsonPrimitive.content)
            val total = item.getValue("total").jsonPrimitive.int

            assertEquals("$mode of $total", item.getValue("shown").jsonPrimitive.int, shownRowCount(mode, total))
        }
        assertEquals(3, rules.getValue("peek").jsonPrimitive.int)
    }

    @Test
    fun `growing matches the web for every change of height`() {
        val grows: JsonArray = rules.getValue("grows").jsonArray
        assertEquals(9, grows.size)
        for (case in grows) {
            val item: JsonObject = case.jsonObject
            val from = modeOf(item.getValue("from").jsonPrimitive.content)
            val to = modeOf(item.getValue("to").jsonPrimitive.content)

            assertEquals("$from to $to", item.getValue("grows").jsonPrimitive.boolean, from.growsTo(to))
        }
    }

    @Test
    fun `an unknown stored height is one line`() {
        assertEquals(ExecutionDrawerMode.One, ExecutionDrawerMode.fromCode("robots"))
        assertEquals(ExecutionDrawerMode.One, ExecutionDrawerMode.fromCode(null))
        assertEquals(ExecutionDrawerMode.All, ExecutionDrawerMode.fromCode("all"))
    }
}
