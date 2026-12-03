package app.braid.mobile.ui.agenda

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/** A linha da Agenda no livro-razão (o que o `agenda-day.test.tsx` do web confere no DOM, e o fixture `agenda-row`). O Compose só pinta este modelo. */
class AgendaRowLayoutTest {
    private val now = Instant.parse("2026-09-14T10:00:00-03:00")

    private fun card(
        actor: TaskActor = TaskActor.Human,
        kind: TaskKind = TaskKind.Common,
        priority: TaskPriority = TaskPriority.Medium,
        start: String? = "2026-09-14T09:00:00-03:00",
        end: String? = "2026-09-14T10:30:00-03:00",
        tags: List<String> = emptyList(),
    ) = TaskCard(
        id = "task",
        actor = actor,
        kind = kind,
        status = if (actor == TaskActor.Agent) TaskStatus.Running else TaskStatus.Todo,
        name = "Revisar proposta",
        startedAt = start?.let(Instant::parse),
        estimatedFinishAt = end?.let(Instant::parse),
        longRunning = false,
        tags = tags,
        revision = 1,
        priority = priority,
        project = Project.Personal,
    )

    @Test
    fun `the time column has the start and the end, and the title line the duration`() {
        val layout = agendaRowLayout(card(), now)

        assertEquals("09:00", layout.start)
        assertEquals("10:30", layout.end)
        assertEquals("1h30", layout.duration)
        assertEquals("Padrão", layout.kindName)
    }

    @Test
    fun `without a planned end there is no end time nor duration`() {
        val layout = agendaRowLayout(card(end = null), now)

        assertNull(layout.end)
        assertNull(layout.duration)
    }

    @Test
    fun `the priority shows unless it is low, for a person and for an agent`() {
        assertEquals(TaskPriority.High, agendaRowLayout(card(priority = TaskPriority.High), now).priority)
        assertEquals(TaskPriority.Urgent, agendaRowLayout(card(actor = TaskActor.Agent, priority = TaskPriority.Urgent), now).priority)
        assertNull(agendaRowLayout(card(priority = TaskPriority.Low), now).priority)
    }

    @Test
    fun `two tags fit beside the kind, and the rest becomes the plus count`() {
        val layout = agendaRowLayout(card(tags = listOf("casa", "foco", "rotina", "saude")), now)

        assertEquals(listOf("casa", "foco"), layout.tags)
        assertEquals(2, layout.hiddenTags)
    }

    @Test
    fun `the position and the shown status follow the web (agenda-row fixture)`() {
        val fixture = Fixtures.json("agenda-row").jsonObject
        val fixtureNow = Instant.parse(fixture.getValue("now").jsonPrimitive.content)
        val cards =
            fixture.getValue("cards").jsonArray.map { BraidJson.decodeFromJsonElement(TaskCardDto.serializer(), it).toDomain() }
        val rows = fixture.getValue("rows").jsonArray.map { it.jsonObject }
        assertEquals(rows.size, cards.size)
        rows.zip(cards).forEach { (row, card) ->
            val layout = agendaRowLayout(card, fixtureNow)
            assertEquals("position of ${card.id}", row.getValue("position").jsonPrimitive.content, layout.position.name.lowercase())
            val status =
                row
                    .getValue("status")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals("status of ${card.id}", status, layout.status?.code)
        }
    }

    @Test
    fun `the heading is the chosen day, with the weekday and without the year, like the web`() {
        for (case in Fixtures
            .json("agenda-row")
            .jsonObject
            .getValue("headings")
            .jsonArray
            .map { it.jsonObject }) {
            val dayKey = case.getValue("dayKey").jsonPrimitive.content
            assertEquals(dayKey, case.getValue("heading").jsonPrimitive.content, agendaHeading(dayKey))
        }
    }
}
