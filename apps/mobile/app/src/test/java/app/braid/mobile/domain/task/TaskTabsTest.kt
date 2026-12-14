package app.braid.mobile.domain.task

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/**
 * As quatro abas da lista de Tarefas e o "quando" do card, conferidos contra a implementação de referência em TypeScript
 * (`scripts/mobile/fixtures/task-tabs.ts`): quais linhas cada aba mostra, em que ordem, quantas contam, e o texto do quando.
 */
class TaskTabsTest {
    private val fixture = Fixtures.json("task-tabs").jsonObject
    private val now = Instant.parse(fixture.getValue("now").jsonPrimitive.content)

    private fun cards(element: JsonElement): List<TaskCard> =
        element.jsonArray.map { BraidJson.decodeFromJsonElement(TaskCardDto.serializer(), it).toDomain() }

    private val tracked = cards(fixture.getValue("tracked"))
    private val reference = cards(fixture.getValue("reference"))

    private fun roots(list: List<TaskCard>): List<TaskCard> = nestSubtasks(oneRowPerSeries(list)).roots

    private fun checkTabs(
        rows: List<TaskCard>,
        expected: List<JsonElement>,
    ) {
        val tabs = tabsOf(rows)
        assertEquals(expected.size, tabs.size)
        for ((tab, entry) in tabs.zip(expected)) {
            val case = entry.jsonObject
            assertEquals(case.getValue("tab").jsonPrimitive.content, tab.tab.code)
            assertEquals(case.getValue("ids").jsonArray.map { it.jsonPrimitive.content }, tab.cards.map { it.id })
            assertEquals(case.getValue("count").jsonPrimitive.int, tab.count)
        }
    }

    private fun textOf(element: JsonElement): String? = if (element is JsonNull) null else element.jsonPrimitive.content

    @Test
    fun `the rows are one per series and a subtask with its parent in the rows is not a row`() {
        val expected = fixture.getValue("roots").jsonArray.map { it.jsonPrimitive.content }

        assertEquals(expected, roots(tracked + reference).map { it.id })
    }

    @Test
    fun `each tab holds the rows of its status, in the order of the spec, with the count beside it`() {
        checkTabs(roots(tracked + reference), fixture.getValue("tabs").jsonArray)
    }

    @Test
    fun `a task without status is a row but lives in no tab`() {
        assertEquals(listOf("open", "reserved", "done", "cancelled"), tabsOf(roots(tracked + reference)).map { it.tab.code })
        for (card in reference) {
            assertNull(card.id, tabOf(card))
            assertEquals(card.id, false, tabsOf(roots(tracked + reference)).any { tab -> tab.cards.any { it.id == card.id } })
        }
    }

    @Test
    fun `an agent task has no tab, and an unknown person status stays in Em aberto`() {
        val person = tracked.first { it.status == TaskStatus.Todo }

        assertNull(tabOf(person.copy(actor = TaskActor.Agent)))
        assertEquals(TaskTab.Open, tabOf(person.copy(status = TaskStatus.Unknown)))
        assertNull(tabOf(person.copy(status = null)))
    }

    @Test
    fun `the tab a card lands in when it gets a status is the tab of that status`() {
        assertEquals(TaskTab.Done, tabOfStatus(TaskStatus.Done))
        assertEquals(TaskTab.Cancelled, tabOfStatus(TaskStatus.Cancel))
        assertEquals(TaskTab.Reserved, tabOfStatus(TaskStatus.Reserved))
        assertEquals(TaskTab.Open, tabOfStatus(TaskStatus.Todo))
        assertNull(tabOfStatus(null))
    }

    @Test
    fun `the when of the card says how far the date is, in red only when it is late`() {
        val all = tracked + reference
        for (entry in fixture.getValue("whens").jsonArray) {
            val case = entry.jsonObject
            val id = case.getValue("id").jsonPrimitive.content
            val card = all.firstOrNull { it.id == id } ?: continue
            val expected = case.getValue("when")

            val actual = cardRowWhen(card, now)

            if (expected is JsonNull) {
                assertNull(id, actual)
                continue
            }
            val wanted = expected.jsonObject
            assertEquals(id, textOf(wanted.getValue("relative")), actual?.relative)
            assertEquals(id, textOf(wanted.getValue("detail")), actual?.detail)
            assertEquals(
                id,
                wanted
                    .getValue("overdue")
                    .jsonPrimitive.content
                    .toBoolean(),
                actual?.overdue,
            )
        }
    }
}
