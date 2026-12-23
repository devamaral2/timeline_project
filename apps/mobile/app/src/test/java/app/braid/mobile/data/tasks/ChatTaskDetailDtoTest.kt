package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O detalhe da tarefa `chat` traz o provedor da conversa, que o detalhe de agente de antes não lia. */
class ChatTaskDetailDtoTest {
    private fun detail(name: String) = BraidJson.decodeFromString(TaskDetailDto.serializer(), Fixtures.text(name)).toDomain()

    @Test
    fun `a conversation with the model mode carries the provider of its first turn`() {
        val card = detail("task-detail-chat").card

        assertEquals(TaskKind.Chat, card.kind)
        assertEquals(ModelProvider.OpenAi, card.model?.provider)
        assertEquals(listOf("treino"), card.tags)
    }

    @Test
    fun `a local chat carries no model`() {
        assertNull(detail("task-detail-chat-local").card.model)
    }
}
