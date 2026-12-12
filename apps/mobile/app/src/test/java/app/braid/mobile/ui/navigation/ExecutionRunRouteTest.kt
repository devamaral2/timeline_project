package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.execution.ExecutionRun
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** Aonde a linha da gaveta de execução leva (S31b, spec 346): toda linha é uma conversa e abre o resumo dela pelo id. */
class ExecutionRunRouteTest {
    private fun run(id: String) =
        ExecutionRun(id, "Treinos da semana", TaskStatus.Running, Project.Personal, Instant.parse("2026-09-14T14:55:00Z"))

    @Test
    fun `every row opens the conversation by its id, never a task detail`() {
        assertEquals(ConversationRoute("conv-9f3a"), executionRunRoute(run("conv-9f3a")))
        assertEquals(ConversationRoute("chat-1"), executionRunRoute(run("chat-1")))
    }
}
