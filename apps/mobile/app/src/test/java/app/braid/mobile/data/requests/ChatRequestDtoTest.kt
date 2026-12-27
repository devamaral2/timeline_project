package app.braid.mobile.data.requests

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.request.TraceKind
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A conversa do assistente é uma tarefa `chat` (spec 135, ticket 123). O app lê o pedido dela sem quebrar: o tipo novo
 * entra no enum, e os campos que ele ainda não mostra (`turns`, `turnId`) são ignorados, com o topo espelhando o último turno.
 */
class ChatRequestDtoTest {
    @Test
    fun `a chat request decodes with the type of the contract and mirrors its last turn`() {
        val request = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text("request-chat")).toDomain()

        assertEquals(TaskKind.Chat, request.kind)
        assertEquals(TaskStatus.Queued, request.status)
        assertEquals("e o de quinta?", request.text)
        assertEquals("Treinos da semana", request.title)
    }

    @Test
    fun `skip review is read from the request, and missing means on`() {
        fun read(name: String) = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text(name)).toDomain()

        assertTrue(read("request-chat-done").skipReview)
        assertFalse(read("request-chat-skip-off").skipReview)
        // Conversas anteriores à opção e os pedidos que não são conversa não trazem o campo: vale ligada.
        assertTrue(read("request-done").skipReview)
    }

    @Test
    fun `the trace of a turn lists each external write with its outcome and what released it`() {
        val request = BraidJson.decodeFromString(RequestDto.serializer(), Fixtures.text("chat-open-writes")).toDomain()

        val writes =
            request.turns
                .single()
                .trace!!
                .entries
                .filter { it.kind == TraceKind.ExternalWrite }
        assertEquals(
            listOf("Criar uma issue em dono/repo", "Fazer o merge de um pull request em dono/repo (#3)"),
            writes.map { it.label },
        )
        assertEquals(
            listOf("Feita · Saiu pela regra do repositório escolhido", "Retida, não foi enviada"),
            writes.map { it.summary },
        )
    }
}
