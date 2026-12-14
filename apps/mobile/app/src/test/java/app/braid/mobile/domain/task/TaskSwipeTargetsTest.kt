package app.braid.mobile.domain.task

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O que cada gesto faz, por status (ADR 0047, prancha "Gestos na lista de tarefas"). */
class TaskSwipeTargetsTest {
    private fun card(
        status: TaskStatus?,
        actor: TaskActor = TaskActor.Human,
    ) = TaskCard(
        id = "task",
        actor = actor,
        kind = TaskKind.Common,
        status = status,
        name = "Tarefa",
        startedAt = null,
        estimatedFinishAt = null,
        longRunning = false,
        tags = emptyList(),
        revision = 1,
    )

    @Test
    fun `Em aberto and Sem status reserve to the left, finish to the right, and hold chooses Feito or Cancelar`() {
        for (status in listOf(TaskStatus.Todo, null)) {
            val targets = checkNotNull(taskSwipeTargets(card(status)))

            assertEquals(TaskStatus.Reserved, targets.left)
            assertEquals(TaskStatus.Done, targets.right)
            assertEquals(listOf(TaskStatus.Done, TaskStatus.Cancel), targets.hold)
        }
    }

    @Test
    fun `Reservada goes back to Em aberto to the left, finishes to the right and holds Feito or Cancelar`() {
        val targets = checkNotNull(taskSwipeTargets(card(TaskStatus.Reserved)))

        assertEquals(TaskStatus.Todo, targets.left)
        assertEquals(TaskStatus.Done, targets.right)
        assertEquals(listOf(TaskStatus.Done, TaskStatus.Cancel), targets.hold)
    }

    @Test
    fun `Feita and Cancelada go back to Em aberto to the right and have nothing to the left`() {
        for (status in listOf(TaskStatus.Done, TaskStatus.Cancel)) {
            val targets = checkNotNull(taskSwipeTargets(card(status)))

            assertEquals(TaskStatus.Todo, targets.right)
            assertNull(targets.left)
            assertEquals(emptyList<TaskStatus>(), targets.hold)
        }
    }

    @Test
    fun `an agent task does not swipe`() {
        assertNull(taskSwipeTargets(card(TaskStatus.Running, TaskActor.Agent)))
    }
}
