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
 * As abas da lista de Tarefas e o "quando" do card, conferidos contra a implementação de referência em TypeScript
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
    fun `without the reference route the Sem status tab is empty and the others do not change`() {
        val without = fixture.getValue("withoutReference").jsonObject

        assertEquals(without.getValue("roots").jsonArray.map { it.jsonPrimitive.content }, roots(tracked).map { it.id })
        checkTabs(roots(tracked), without.getValue("tabs").jsonArray)
    }

    @Test
    fun `an agent task has no tab, and an unknown person status stays in Em aberto`() {
        val person = tracked.first { it.status == TaskStatus.Todo }

        assertNull(tabOf(person.copy(actor = TaskActor.Agent)))
        assertEquals(TaskTab.Open, tabOf(person.copy(status = TaskStatus.Unknown)))
        assertEquals(TaskTab.NoStatus, tabOf(person.copy(status = null)))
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
