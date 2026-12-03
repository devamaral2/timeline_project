package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os pedidos do detalhe da tarefa trazem o tipo da tarefa deles (#190), que o detalhe desenha no lugar do robô genérico. */
class TaskRequestKindDtoTest {
    private val requests = BraidJson.decodeFromString(TaskDetailDto.serializer(), Fixtures.text("task-detail-person")).toDomain().requests

    @Test
    fun `a request carries the kind of its task`() {
        assertEquals(listOf(TaskKind.Chat, TaskKind.BuildRequest), requests.filter { it.id != "req-1" }.map { it.kind })
    }

    @Test
    fun `a request without a kind in an older answer falls back to the request kind`() {
        assertEquals(TaskKind.Request, requests.single { it.id == "req-1" }.kind)
    }

    @Test
    fun `a kind the app does not know does not break the detail`() {
        val dto =
            BraidJson.decodeFromString(
                TaskRequestDto.serializer(),
                """{"id":"r","name":"n","relation":"updates","at":"2026-09-10T15:00:00.000Z","kind":"novo_tipo"}""",
            )

        assertEquals(TaskKind.Request, dto.toDomain().kind)
    }
}
