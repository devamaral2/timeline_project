package app.braid.mobile.domain.task

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O que cada parada do gesto faz, por status (ADR 0047, spec "Deslizar com paradas", tabela "O que cada parada faz"). */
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

    private fun stop(element: JsonElement): TaskSwipeStop? {
        if (element is JsonNull) return null
        val case = element.jsonObject
        return TaskSwipeStop(
            status = TaskStatus.fromCode(case.getValue("status").jsonPrimitive.content),
            label = case.getValue("label").jsonPrimitive.content,
            stays = case.getValue("returns").jsonPrimitive.boolean,
        )
    }

    @Test
    fun `every status in the list and in the agenda has the stops of the web taskSwipe`() {
        val cases = Fixtures.json("task-swipe-cases").jsonArray
        for (entry in cases) {
            val case = entry.jsonObject
            val code = case.getValue("status").let { if (it is JsonNull) null else it.jsonPrimitive.content }
            val context =
                if (case.getValue("context").jsonPrimitive.content ==
                    "agenda"
                ) {
                    TaskSwipeContext.Agenda
                } else {
                    TaskSwipeContext.Tasks
                }
            val where = "${code ?: "sem status"} em $context"

            val targets = checkNotNull(taskSwipeTargets(card(code?.let(TaskStatus::fromCode)), context)) { where }

            assertEquals(where, stop(case.getValue("right")), targets.right)
            assertEquals(where, stop(case.getValue("rightSecond")), targets.rightSecond)
            assertEquals(where, stop(case.getValue("left")), targets.left)
        }
        assertEquals(10, cases.size)
    }

    @Test
    fun `Em aberto and Sem status finish on the first stop, cancel on the second and reserve to the left`() {
        for (status in listOf(TaskStatus.Todo, null)) {
            val targets = checkNotNull(taskSwipeTargets(card(status)))

            assertEquals(TaskStatus.Done, targets.right?.status)
            assertEquals(TaskStatus.Cancel, targets.rightSecond?.status)
            assertEquals(TaskStatus.Reserved, targets.left?.status)
        }
    }

    @Test
    fun `Reservada finishes or cancels to the right and goes back to Em aberto to the left`() {
        val targets = checkNotNull(taskSwipeTargets(card(TaskStatus.Reserved)))

        assertEquals(TaskStatus.Done, targets.right?.status)
        assertEquals(TaskStatus.Cancel, targets.rightSecond?.status)
        assertEquals(TaskStatus.Todo, targets.left?.status)
    }

    @Test
    fun `Feita and Cancelada go back to Em aberto on the first stop, with no second stop and nothing to the left`() {
        for (status in listOf(TaskStatus.Done, TaskStatus.Cancel)) {
            val targets = checkNotNull(taskSwipeTargets(card(status)))

            assertEquals(TaskStatus.Todo, targets.right?.status)
            assertNull(targets.rightSecond)
            assertNull(targets.left)
        }
    }

    @Test
    fun `in the agenda Feito and Em aberto stay in the day and Reservar and Cancelar leave it`() {
        val open = checkNotNull(taskSwipeTargets(card(TaskStatus.Todo), TaskSwipeContext.Agenda))
        assertEquals(true, open.right?.stays)
        assertEquals(false, open.rightSecond?.stays)
        assertEquals(false, open.left?.stays)

        val done = checkNotNull(taskSwipeTargets(card(TaskStatus.Done), TaskSwipeContext.Agenda))
        assertEquals(true, done.right?.stays)
    }

    @Test
    fun `an agent task does not swipe`() {
        assertNull(taskSwipeTargets(card(TaskStatus.Running, TaskActor.Agent)))
    }
}
