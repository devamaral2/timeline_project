package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.chat.providerName
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.task.TaskStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Os nove ícones quadrados de status de agente: desenho, cor e movimento, conferidos contra a tabela do web (ticket 63). */
class AgentStatusIconTest {
    private val agentStatuses =
        listOf(
            TaskStatus.AwaitingActivation,
            TaskStatus.Preparing,
            TaskStatus.Queued,
            TaskStatus.Running,
            TaskStatus.Waiting,
            TaskStatus.Completed,
            TaskStatus.Interrupted,
            TaskStatus.Failed,
            TaskStatus.Cancelled,
        )

    @Test
    fun `each status has its colour tone`() {
        val tones =
            mapOf(
                TaskStatus.Preparing to AgentIconTone.Muted,
                TaskStatus.Queued to AgentIconTone.Muted,
                TaskStatus.Cancelled to AgentIconTone.Muted,
                TaskStatus.Running to AgentIconTone.Accent,
                TaskStatus.Waiting to AgentIconTone.Warning,
                TaskStatus.AwaitingActivation to AgentIconTone.Warning,
                TaskStatus.Interrupted to AgentIconTone.Warning,
                TaskStatus.Completed to AgentIconTone.Success,
                TaskStatus.Failed to AgentIconTone.Destructive,
            )

        for (status in agentStatuses) assertEquals("$status", tones.getValue(status), agentStatusIcon(status).tone)
    }

    @Test
    fun `the square frame varies only for preparing and completed`() {
        val frames = agentStatuses.associateWith { agentStatusIcon(it).frame }

        assertEquals(AgentIconFrame.Dashed, frames.getValue(TaskStatus.Preparing))
        assertEquals(AgentIconFrame.Solid, frames.getValue(TaskStatus.Completed))
        for (status in agentStatuses - setOf(TaskStatus.Preparing, TaskStatus.Completed)) {
            assertEquals("$status", AgentIconFrame.Plain, frames.getValue(status))
        }
    }

    @Test
    fun `preparing draws nothing inside and every other status draws something`() {
        assertTrue(agentStatusIcon(TaskStatus.Preparing).inside.isEmpty())
        for (status in agentStatuses - TaskStatus.Preparing) assertTrue("$status", agentStatusIcon(status).inside.isNotEmpty())
    }

    @Test
    fun `the nine drawings are all different`() {
        assertEquals(9, agentStatuses.map { agentStatusIcon(it) }.toSet().size)
    }

    @Test
    fun `what is drawn inside is centred on the middle of the 20 grid`() {
        for (status in agentStatuses - TaskStatus.Preparing) {
            val box = agentStatusIcon(status).insideBounds()
            assertTrue("$status horizontal: ${box.centerX}", abs(box.centerX - 10f) <= 0.3f)
            assertTrue("$status vertical: ${box.centerY}", abs(box.centerY - 10f) <= 0.3f)
        }
    }

    @Test
    fun `only running pulses`() {
        for (status in agentStatuses) {
            val expected =
                when (status) {
                    TaskStatus.Running -> AgentIconMotion.Pulse
                    else -> AgentIconMotion.None
                }
            assertEquals("$status", expected, agentStatusIcon(status).motion(reducedMotion = false))
        }
    }

    @Test
    fun `with reduced motion no icon moves`() {
        for (status in agentStatuses) assertEquals("$status", AgentIconMotion.None, agentStatusIcon(status).motion(reducedMotion = true))
    }

    @Test
    fun `a status that is not an agent's, or unknown, is the plain muted square`() {
        for (status in listOf(null, TaskStatus.Unknown, TaskStatus.Done)) {
            val icon = agentStatusIcon(status)
            assertEquals(AgentIconTone.Muted, icon.tone)
            assertEquals(AgentIconFrame.Plain, icon.frame)
            assertTrue(icon.inside.isEmpty())
        }
    }

    @Test
    fun `the status names are the web's`() {
        val names =
            listOf(
                "Aguardando sua ativação",
                "Preparando",
                "Na fila",
                "Trabalhando",
                "Esperando",
                "Concluído",
                "Interrompido",
                "Falhou",
                "Cancelado",
            )

        assertEquals(names, agentStatuses.map { agentStatusLabel(it) })
        assertEquals(null, agentStatusLabel(TaskStatus.Unknown))
    }

    @Test
    fun `the provider names are the web's`() {
        val known = listOf(ModelProvider.Anthropic, ModelProvider.OpenAi, ModelProvider.OpenRouter, ModelProvider.ClaudeCode)
        assertEquals(listOf("Anthropic", "OpenAI", "OpenRouter", "Claude (local)"), known.map { it.knownLabel })
        // O catálogo é do servidor: um provedor que o app não nomeia usa o nome da lista ou, fora dela, o próprio id.
        val groq = ModelProvider("groq")
        assertNull(groq.knownLabel)
        assertEquals("groq", providerName(null, groq))
    }
}
