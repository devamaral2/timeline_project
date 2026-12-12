package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.execution.ExecutionRun
import app.braid.mobile.domain.execution.ExecutionTarget
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Test

/** Aonde a linha da gaveta de execução leva (S31c, spec 346): a conversa abre o resumo dela pelo id; a tarefa, o detalhe. */
class ExecutionRunRouteTest {
    private fun run(target: ExecutionTarget) =
        ExecutionRun("conv-9f3a", "Treinos da semana", TaskStatus.Running, Project.Personal, null, target)

    @Test
    fun `a conversation row opens the conversation by its id, not a task detail`() {
        assertEquals(ConversationRoute("conv-9f3a"), executionRunRoute(run(ExecutionTarget.Conversation)))
    }

    @Test
    fun `a task row keeps opening the task detail`() {
        assertEquals(TaskDetailRoute("conv-9f3a"), executionRunRoute(run(ExecutionTarget.Task)))
    }
}
