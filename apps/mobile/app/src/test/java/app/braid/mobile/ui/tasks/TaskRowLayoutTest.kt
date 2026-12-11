package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleFrequency
import app.braid.mobile.domain.task.ScheduleMode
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
 * A arrumação da Linha Pura (o que o `task-row.test.tsx` do web confere no DOM): o tipo colado no título, a ponta direita
 * com o "quando", a duração, o status do agente e o projeto, e as tags numa segunda linha com o `+N`. O Compose só pinta
 * este modelo.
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
        hermes: Boolean = false,
        local: Boolean = false,
        agent: String? = null,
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
        hermes = hermes,
        local = local,
        agent = agent,
    )

    private fun agentCard(
        status: TaskStatus = TaskStatus.Completed,
        priority: TaskPriority = TaskPriority.Medium,
        project: Project = Project.Personal,
        model: ModelSelection? = null,
        kind: TaskKind = TaskKind.Request,
        hermes: Boolean = false,
        withTimes: Boolean = false,
    ) = card(
        withTimes = withTimes,
        actor = TaskActor.Agent,
        kind = kind,
        status = status,
        priority = priority,
        project = project,
        model = model,
        hermes = hermes,
    )

    @Test
    fun `the project mark closes the title line, the same for a person and an agent`() {
        assertEquals(timelineProject, taskRowLayout(card(project = timelineProject, withTimes = true), now).project)
        assertEquals(timelineProject, taskRowLayout(agentCard(project = timelineProject), now).project)
        assertEquals(Project.Personal, taskRowLayout(card(), now).project)
    }

    @Test
    fun `the kind goes by its Portuguese name, not the contract code`() {
        val person = taskRowLayout(card(kind = TaskKind.Training), now)
        val agent = taskRowLayout(agentCard(kind = TaskKind.Request), now)

        assertEquals(TaskKind.Training, person.kind)
        assertEquals("Treino", person.kindName)
        assertEquals("Pedido", agent.kindName)
    }

    @Test
    fun `a person's row has the when and the duration on the right, and no agent status`() {
        val layout = taskRowLayout(card(withTimes = true), now)

        assertEquals("Hoje, 09:00", layout.whenText)
        assertEquals("1h30", layout.duration)
        assertEquals(false, layout.isAgent)
        assertNull(layout.agentStatus)
    }

    @Test
    fun `an agent's row carries the status icon and the duration next to the when`() {
        val layout = taskRowLayout(agentCard(status = TaskStatus.Running, withTimes = true), now)

        assertEquals(true, layout.isAgent)
        assertEquals(TaskStatus.Running, layout.agentStatus)
        assertEquals("1h30", layout.duration)
    }

    @Test
    fun `a local chat row says its route, and a chat without the flag says none`() {
        val local = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat, local = true), now)
        val plain = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat), now)

        assertEquals("Claude (local)", local.routeName)
        assertNull(plain.routeName)
    }

    @Test
    fun `a conversation row says the label of the profile that attends it, the old Hermes as Hermes and nothing otherwise`() {
        val profiled = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat, agent = "refeicoes"), now)
        val email = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat, agent = "email"), now)
        val unknown = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat, agent = "agente-novo"), now)
        val hermes = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat, hermes = true), now)
        val plain = taskRowLayout(card(actor = TaskActor.Agent, kind = TaskKind.Chat), now)
        val person = taskRowLayout(card(), now)

        assertEquals("Refeições", profiled.agentName)
        assertEquals("E-mail e treinos", email.agentName)
        assertEquals("agente-novo", unknown.agentName)
        assertEquals("Hermes", hermes.agentName)
        assertNull(plain.agentName)
        assertNull(person.agentName)
    }

    @Test
    fun `a scheduled task row has no when and says its status and rule on the second line`() {
        val schedule =
            Schedule(
                mode = ScheduleMode.Repeat,
                date = "2026-09-01",
                time = "07:00",
                frequency = ScheduleFrequency.Daily,
                interval = 1,
                weekdays = 0,
                monthDay = 1,
                expression = "",
                timeZone = "America/Sao_Paulo",
            )
        val cron = agentCard(kind = TaskKind.Cron, status = TaskStatus.Queued, withTimes = true).copy(schedule = schedule)

        val layout = taskRowLayout(cron, now)

        assertNull(layout.whenText)
        assertEquals("Aguardando próxima execução", layout.scheduledStatus)
        assertEquals("Todo dia · 07:00", layout.scheduleText)
        assertEquals(TaskStatus.Queued, layout.agentStatus)
    }

    @Test
    fun `any other row has no scheduled status and no rule`() {
        val layout = taskRowLayout(agentCard(), now)

        assertNull(layout.scheduledStatus)
        assertNull(layout.scheduleText)
    }

    @Test
    fun `up to three tags show, and the rest becomes the plus count`() {
        val layout = taskRowLayout(card(tags = listOf("casa", "foco", "rotina", "saude", "leitura")), now)

        assertEquals(listOf("casa", "foco", "rotina"), layout.tags)
        assertEquals(2, layout.hiddenTags)
    }

    @Test
    fun `without tags there is no tags line`() {
        val layout = taskRowLayout(card(), now)

        assertTrue(layout.tags.isEmpty())
        assertEquals(0, layout.hiddenTags)
    }

    @Test
    fun `without a start and an end there is no duration`() {
        assertNull(taskRowLayout(card(), now).duration)
        assertFalse(taskRowLayout(card(), now).overdue)
    }
}
