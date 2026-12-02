package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RowTagPartition
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * A arrumação da Linha Pura (o que o `task-row.test.tsx` do web confere no DOM): o tipo na frente do título, o quando
 * completo e o compacto, a duração e a partição das tags. O Compose só pinta este modelo.
 */
class TaskRowLayoutTest {
    private val now = Instant.parse("2026-09-14T10:00:00-03:00")
    private val timelineProject = Project(id = "p-tp", name = "timeline_project", personal = false)

    private fun card(
        actor: TaskActor = TaskActor.Human,
        kind: TaskKind = TaskKind.Common,
        status: TaskStatus? = TaskStatus.Todo,
        priority: TaskPriority = TaskPriority.Medium,
        tags: List<String> = emptyList(),
        project: Project = Project.Personal,
        withTimes: Boolean = false,
    ) = TaskCard(
        id = "task",
        actor = actor,
        kind = kind,
        status = status,
        name = "Revisar proposta",
        startedAt = if (withTimes) Instant.parse("2026-09-14T09:00:00-03:00") else null,
        estimatedFinishAt = if (withTimes) Instant.parse("2026-09-14T10:30:00-03:00") else null,
        longRunning = false,
        tags = tags,
        revision = 1,
        priority = priority,
        project = project,
    )

    private fun agentCard(
        status: TaskStatus = TaskStatus.Completed,
        kind: TaskKind = TaskKind.Request,
    ) = card(actor = TaskActor.Agent, kind = kind, status = status)

    @Test
    fun `the person row carries the planned duration and the project mark`() {
        val layout = taskRowLayout(card(project = timelineProject, withTimes = true), now)

        assertFalse(layout.isAgent)
        assertEquals("Revisar proposta", layout.title)
        assertEquals(TaskKind.Common, layout.kind)
        assertEquals("Hoje, 09:00", layout.whenText)
        assertEquals("1h30", layout.duration)
        assertNull(layout.status)
        assertEquals(timelineProject, layout.project)
        assertNull(layout.kindHue)
    }

    @Test
    fun `the agent row carries the run duration and the status icon, and no project name`() {
        val layout =
            taskRowLayout(
                agentCard().copy(
                    startedAt = Instant.parse("2026-09-14T09:58:20-03:00"),
                    finishedAt = Instant.parse("2026-09-14T10:00:00-03:00"),
                ),
                now,
            )

        assertTrue(layout.isAgent)
        assertEquals("1m 40s", layout.duration)
        assertEquals(TaskStatus.Completed, layout.status)
        assertEquals("diario", layout.project.name)
    }

    @Test
    fun `while the agent runs, the when is already the elapsed time and the duration is not repeated`() {
        val layout =
            taskRowLayout(
                agentCard(status = TaskStatus.Running).copy(startedAt = Instant.parse("2026-09-14T09:48:00-03:00")),
                now,
            )

        assertEquals("há 12 min", layout.whenText)
        assertEquals("há 12m", layout.whenCompact)
        assertNull(layout.duration)
    }

    @Test
    fun `the compact when abbreviates the day and the time`() {
        assertEquals("09:00", taskRowLayout(card(withTimes = true), now).whenCompact)
        assertEquals(
            "Ontem",
            taskRowLayout(card().copy(startedAt = Instant.parse("2026-09-13T09:00:00-03:00")), now).whenCompact,
        )
        assertEquals(
            "11 set",
            taskRowLayout(card().copy(startedAt = Instant.parse("2026-09-11T00:00:00-03:00")), now).whenCompact,
        )
    }

    @Test
    fun `tags keep only one row and count the rest`() {
        val layout = taskRowLayout(card(tags = listOf("casa", "leitura", "whatsapp", "viagem", "foco")), now)

        assertEquals(RowTagPartition(listOf("casa", "leitura", "whatsapp"), 2), layout.tags)
    }

    @Test
    fun `only the agent kinds carry a hue`() {
        assertEquals(187.8f, taskRowLayout(agentCard(kind = TaskKind.Request), now).kindHue)
        assertEquals(342f, taskRowLayout(agentCard(kind = TaskKind.Chat), now).kindHue)
        assertNull(taskRowLayout(card(kind = TaskKind.Meal), now).kindHue)
        assertNull(taskRowLayout(card(kind = TaskKind.Training), now).kindHue)
    }

    @Test
    fun `overdue marks the when of a todo whose day has passed`() {
        val overdue = taskRowLayout(card().copy(startedAt = Instant.parse("2026-09-13T09:00:00-03:00")), now)

        assertTrue(overdue.overdue)
        assertEquals("Era ontem", overdue.whenText)
    }
}
