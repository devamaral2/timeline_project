package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * A arrumação do card da tarefa (ADR 0047): o título com o tipo na ponta e, embaixo, o projeto, o quando, as tags (todas) e,
 * na ponta, o status e a prioridade. O Compose só pinta este modelo.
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
        model: ModelSelection? = null,
        local: Boolean = false,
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
        model = model,
        local = local,
    )

    @Test
    fun `the project mark opens the second line`() {
        assertEquals(timelineProject, taskRowLayout(card(project = timelineProject, withTimes = true), now).project)
        assertEquals(Project.Personal, taskRowLayout(card(), now).project)
    }

    @Test
    fun `the kind goes by its Portuguese name, not the contract code`() {
        val layout = taskRowLayout(card(kind = TaskKind.Training), now)

        assertEquals(TaskKind.Training, layout.kind)
        assertEquals("Treino", layout.kindName)
    }

    @Test
    fun `the when comes from the card dates, and a card without dates has none`() {
        assertNull(taskRowLayout(card(), now).whenText)

        val detail = taskRowLayout(card(withTimes = true), now).whenText?.detail
        assertTrue(detail.orEmpty().contains("09:00"))
    }

    @Test
    fun `every tag goes to the second line, which wraps`() {
        val layout = taskRowLayout(card(tags = listOf("casa", "foco", "rotina", "saude", "leitura")), now)

        assertEquals(listOf("casa", "foco", "rotina", "saude", "leitura"), layout.tags)
    }

    @Test
    fun `without tags there is no tag on the line`() {
        assertTrue(taskRowLayout(card(), now).tags.isEmpty())
    }

    @Test
    fun `the status goes to the glyph, and no status is the Sem status dot`() {
        assertEquals(TaskStatus.Reserved, taskRowLayout(card(status = TaskStatus.Reserved), now).status)
        assertNull(taskRowLayout(card(status = null), now).status)
    }

    @Test
    fun `the priority shows unless it is low`() {
        assertEquals(TaskPriority.High, taskRowLayout(card(priority = TaskPriority.High), now).priority)
        assertNull(taskRowLayout(card(priority = TaskPriority.Low), now).priority)
    }
}
