package app.braid.mobile.domain.execution

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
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
 * A regra da gaveta de execução conferida contra as funções do web: as saídas de `executionRunsOf`, `shownRowCount` e
 * `drawerGrows` vêm de `scripts/mobile/fixtures/execution.ts`, geradas sobre as mesmas listas.
 */
class ExecutionRunsTest {
    private val rules = Fixtures.json("execution-rules").jsonObject

    private fun cards(name: String): List<TaskCard> =
        BraidJson.decodeFromString(ListSerializer(TaskCardDto.serializer()), Fixtures.text(name)).map(TaskCardDto::toDomain)

    private fun requests(name: String): List<AgentRequest> =
        BraidJson.decodeFromString(ListSerializer(RequestDto.serializer()), Fixtures.text(name)).map(RequestDto::toDomain)

    private fun modeOf(code: String) = ExecutionDrawerMode.fromCode(code)

    @Test
    fun `the runs match the web for every list, in the web's order`() {
        val cases = rules.getValue("cases").jsonObject
        assertEquals(7, cases.size)
        for ((name, case) in cases) {
            val input =
                case.jsonObject
                    .getValue("input")
                    .jsonPrimitive.content
            val expected =
                case.jsonObject
                    .getValue("runs")
                    .jsonArray
                    .map { it.jsonPrimitive.content }

            assertEquals("case $name", expected, executionRunsOf(cards(input)).map { it.id })
        }
    }

    @Test
    fun `the mixed list keeps only the in-progress runs, newest first, without steps, schedules or finished ones`() {
        // Esta é a lista escrita à mão no gerador: confere a regra do ticket, não só a igualdade com o web.
        assertEquals(
            listOf("run-newest", "run-preparing", "run-mid", "run-old", "run-nostart"),
            executionRunsOf(cards("execution-list-mixed")).map { it.id },
        )
    }

    @Test
    fun `saved content enters the drawer while it runs or waits for the transcription`() {
        assertEquals(
            listOf("page-running", "video-waiting"),
            executionRunsOf(cards("execution-list-saved")).map { it.id },
        )
    }

    @Test
    fun `a running deploy enters the drawer, and a finished, failed or interrupted one leaves`() {
        val deploys = cards("execution-list-deploy")
        assertEquals(TaskKind.Deploy, deploys.first().kind)
        assertEquals(listOf("deploy-running"), executionRunsOf(deploys).map { it.id })
    }

    @Test
    fun `a chat task card no longer counts, the conversation comes from the requests list`() {
        val chats = cards("execution-list-chat")
        assertEquals(TaskKind.Chat, chats.first().kind)
        // Os três cartões `chat` (dois em andamento, um terminado) ficam de fora; só a execução comum entra.
        assertEquals(listOf("run-mixed"), executionRunsOf(chats).map { it.id })
    }

    @Test
    fun `a conversation only the requests list knows enters the drawer and opens the conversation, by its own id`() {
        val runs = executionRunsOf(emptyList(), requests("execution-requests-mixed"))

        assertEquals(listOf("conv-new", "chat-dup", "conv-local", "conv-queued"), runs.map { it.id })
        assertTrue(runs.all { it.target == ExecutionTarget.Conversation })
        assertEquals("Treinos da semana", runs.first().name)
    }

    @Test
    fun `the final, failed and waiting turns and the plain and scheduled requests are not listed`() {
        val ids = executionRunsOf(emptyList(), requests("execution-requests-mixed")).map { it.id }.toSet()

        for (left in listOf("conv-done", "conv-failed", "conv-waiting", "req-plain", "cron-run-1")) {
            assertFalse("$left should stay out", left in ids)
        }
    }

    @Test
    fun `a local conversation in progress is listed like the others`() {
        val local = executionRunsOf(emptyList(), requests("execution-requests-mixed")).first { it.id == "conv-local" }

        assertEquals(ExecutionTarget.Conversation, local.target)
        assertEquals("No Claude Code", local.name)
    }

    @Test
    fun `an id in both sources is one row, the conversation's, and the other runs keep opening the task`() {
        val runs = executionRunsOf(cards("execution-list-with-conversations"), requests("execution-requests-mixed"))

        assertEquals(1, runs.count { it.id == "chat-dup" })
        assertEquals("Conversa nas duas fontes", runs.first { it.id == "chat-dup" }.name)
        assertEquals(ExecutionTarget.Conversation, runs.first { it.id == "chat-dup" }.target)
        assertEquals(ExecutionTarget.Task, runs.first { it.id == "run-task" }.target)
        assertEquals(ExecutionTarget.Task, runs.first { it.id == "deploy-1" }.target)
        // O cartão `chat` que nenhum pedido da lista confirma (fora dos 50 mais novos) não entra: a conversa é do pedido.
        assertFalse(runs.any { it.id == "chat-legacy" })
    }

    @Test
    fun `the two sources match the web, run by run`() {
        val case = rules.getValue("conversations").jsonObject
        val expected =
            case.getValue("runs").jsonArray.map {
                val run = it.jsonObject
                Triple(
                    run.getValue("id").jsonPrimitive.content,
                    run.getValue("name").jsonPrimitive.content,
                    run.getValue("target").jsonPrimitive.content,
                )
            }
        val actual =
            executionRunsOf(
                cards(case.getValue("cards").jsonPrimitive.content),
                requests(case.getValue("requests").jsonPrimitive.content),
            ).map { Triple(it.id, it.name, if (it.target == ExecutionTarget.Conversation) "conversation" else "task") }

        assertEquals(expected, actual)
        val without =
            executionRunsOf(cards(case.getValue("cards").jsonPrimitive.content)).map { it.id }
        assertEquals(
            case.getValue("withoutRequests").jsonArray.map {
                it.jsonObject
                    .getValue("id")
                    .jsonPrimitive.content
            },
            without,
        )
    }

    @Test
    fun `a run that finishes leaves the list on the next read`() {
        assertEquals(
            listOf("run-preparing", "run-mid", "run-old", "run-nostart"),
            executionRunsOf(cards("execution-list-finished")).map { it.id },
        )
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
    fun `the query asks for the in-progress group, not a loose list`() {
        assertEquals(
            setOf("preparing", "queued", "starting", "running", "awaiting_transcription"),
            EXECUTION_STATUS_FILTER.map { it.code }.toSet(),
        )
    }

    @Test
    fun `an unknown stored height is one line`() {
        assertEquals(ExecutionDrawerMode.One, ExecutionDrawerMode.fromCode("robots"))
        assertEquals(ExecutionDrawerMode.One, ExecutionDrawerMode.fromCode(null))
        assertEquals(ExecutionDrawerMode.All, ExecutionDrawerMode.fromCode("all"))
    }
}
