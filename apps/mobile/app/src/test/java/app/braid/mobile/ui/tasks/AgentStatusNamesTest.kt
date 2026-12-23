package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Test

/** O nome acessível de cada um dos nove status de agente, no padrão "Agente, concluído" do web. */
class AgentStatusNamesTest {
    @Test
    fun `each agent status has its accessible name`() {
        val names =
            mapOf(
                TaskStatus.AwaitingActivation to "Agente, aguardando sua ativação",
                TaskStatus.Preparing to "Agente, preparando",
                TaskStatus.Queued to "Agente, na fila",
                TaskStatus.Running to "Agente, trabalhando",
                TaskStatus.Waiting to "Agente, esperando",
                TaskStatus.Completed to "Agente, concluído",
                TaskStatus.Interrupted to "Agente, interrompido",
                TaskStatus.Failed to "Agente, falhou",
                TaskStatus.Cancelled to "Agente, cancelado",
            )

        for ((status, name) in names) assertEquals("$status", name, taskStatusName(TaskActor.Agent, status))
    }

    @Test
    fun `the person names do not change`() {
        assertEquals("Feito", taskStatusName(TaskActor.Human, TaskStatus.Done))
        assertEquals("Cancelada", taskStatusName(TaskActor.Human, TaskStatus.Cancel))
        assertEquals("Reservada", taskStatusName(TaskActor.Human, TaskStatus.Reserved))
        assertEquals("Em aberto", taskStatusName(TaskActor.Human, TaskStatus.Todo))
    }
}
