package app.braid.mobile.domain.task

import org.junit.Assert.assertEquals
import org.junit.Test

/** Quem executa cada tipo de tarefa (o `humanKinds` do web): só o contorno verde do detalhe depende disto. */
class TaskKindActorTest {
    @Test
    fun `the four person kinds are human`() {
        assertEquals(
            listOf(TaskKind.Common, TaskKind.Meal, TaskKind.Sleep, TaskKind.Training),
            TaskKind.entries.filter { it.actor == TaskActor.Human },
        )
    }

    @Test
    fun `every other kind is an agent kind`() {
        val agent = TaskKind.entries.filter { it.actor == TaskActor.Agent }

        assertEquals(TaskKind.entries.size - 4, agent.size)
        assertEquals(true, TaskKind.Chat in agent && TaskKind.Request in agent && TaskKind.BuildRequest in agent)
    }
}
