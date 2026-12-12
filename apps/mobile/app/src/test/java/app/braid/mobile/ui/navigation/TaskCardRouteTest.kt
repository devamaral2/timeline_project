package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Test

/** Aonde a linha da lista de Tarefas leva (S31c, spec 346): a conversa abre o resumo dela pelo id; as demais, o detalhe da tarefa. */
class TaskCardRouteTest {
    private fun card(kind: TaskKind) =
        TaskCard("conv-9f3a", TaskActor.Agent, kind, TaskStatus.Completed, "Treinos", null, null, false, emptyList(), 0)

    @Test
    fun `a conversation row opens the conversation by its id`() {
        assertEquals(ConversationRoute("conv-9f3a"), taskCardRoute(card(TaskKind.Chat)))
    }

    @Test
    fun `any other row opens the task detail`() {
        assertEquals(TaskDetailRoute("conv-9f3a"), taskCardRoute(card(TaskKind.Request)))
        assertEquals(TaskDetailRoute("conv-9f3a"), taskCardRoute(card(TaskKind.Deploy)))
    }
}
