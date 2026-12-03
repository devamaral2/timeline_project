package app.braid.mobile.ui.agenda

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/** A linha da Agenda no livro-razão (o que o `agenda-day.test.tsx` do web confere no DOM). O Compose só pinta este modelo. */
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
    fun `the row is past, running or upcoming by the clock`() {
        assertEquals(AgendaRowPosition.Running, agendaRowLayout(card(), now).position)
        assertEquals(
            AgendaRowPosition.Past,
            agendaRowLayout(card(start = "2026-09-14T07:00:00-03:00", end = "2026-09-14T08:00:00-03:00"), now).position,
        )
        assertEquals(AgendaRowPosition.Upcoming, agendaRowLayout(card(start = "2026-09-14T11:00:00-03:00", end = null), now).position)
        // Sem fim, o fim é o início: uma tarefa que começou agora já passou.
        assertEquals(AgendaRowPosition.Past, agendaRowLayout(card(start = "2026-09-14T10:00:00-03:00", end = null), now).position)
    }

    @Test
    fun `the heading is the chosen day, with the weekday and without the year`() {
        assertEquals("Quarta-feira, 2 de dezembro", agendaHeading("2026-12-02"))
        assertEquals("Segunda-feira, 14 de setembro", agendaHeading("2026-09-14"))
    }
}
