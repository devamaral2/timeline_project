package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** O detalhe da tarefa `chat` traz o provedor da conversa e a marca do Hermes, que o detalhe de agente de antes não lia. */
class ChatTaskDetailDtoTest {
    private fun detail(name: String) = BraidJson.decodeFromString(TaskDetailDto.serializer(), Fixtures.text(name)).toDomain()

    @Test
    fun `a conversation with the model mode carries the provider of its first turn`() {
        val card = detail("task-detail-chat").card

        assertEquals(TaskKind.Chat, card.kind)
        assertEquals(ModelProvider.OpenAi, card.model?.provider)
        assertFalse(card.hermes)
        assertEquals(listOf("treino"), card.tags)
    }

    @Test
    fun `a conversation with the Hermes carries the flag and no model`() {
        val card = detail("task-detail-chat-hermes").card

        assertTrue(card.hermes)
        assertNull(card.model)
    }

    @Test
    fun `a local chat carries the local flag, no Hermes mark and no model`() {
        val card = detail("task-detail-chat-local").card

        assertTrue(card.local)
        assertFalse(card.hermes)
        assertNull(card.model)
    }

    @Test
    fun `a task of another kind has no Hermes mark`() {
        assertFalse(detail("task-detail-agent").card.hermes)
        assertFalse(detail("task-detail-agent").card.local)
    }
}
