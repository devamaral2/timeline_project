package app.braid.mobile.data.reminder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A dispensa do lembrete é um estado por entrega: quem assina depois a vê, e uma entrega nova não herda a dispensa velha. */
class ReminderAlertPresenceTest {
    private val presence = ReminderAlertPresence()

    @Test
    fun `dispensa depois do inicio da entrega cala o lembrete mesmo para quem assina depois`() {
        presence.beginDelivery("t1:a:0")
        presence.silence(setOf("t1"))

        // A Activity só assina depois do `startActivity`: o estado já está lá.
        assertTrue(presence.isSilenced("t1:a:0", "t1"))
        assertEquals(setOf("t1"), presence.silencedTasks.value.keys)
    }

    @Test
    fun `lembrete novo da mesma tarefa depois da dispensa nao fica calado`() {
        presence.beginDelivery("t1:a:0")
        presence.silence(setOf("t1"))
        presence.beginDelivery("t1:b:0")

        assertTrue(presence.isSilenced("t1:a:0", "t1"))
        assertFalse(presence.isSilenced("t1:b:0", "t1"))
    }

    @Test
    fun `mesma chave entregue de novo depois da dispensa volta a valer`() {
        presence.beginDelivery("t1:a:0")
        presence.silence(setOf("t1"))
        presence.beginDelivery("t1:a:0")

        assertFalse(presence.isSilenced("t1:a:0", "t1"))
    }

    @Test
    fun `dispensa de uma tarefa nao cala as outras nem uma entrega desconhecida`() {
        presence.beginDelivery("t1:a:0")
        presence.beginDelivery("t2:a:0")
        presence.silence(setOf("t1"))

        assertFalse(presence.isSilenced("t2:a:0", "t2"))
        assertFalse(presence.isSilenced("t1:z:0", "t1"))
    }

    @Test
    fun `dispensa sem tarefas nao muda nada`() {
        presence.beginDelivery("t1:a:0")
        presence.silence(emptySet())

        assertFalse(presence.isSilenced("t1:a:0", "t1"))
        assertTrue(presence.silencedTasks.value.isEmpty())
    }

    @Test
    fun `entrega refeita pelo sistema num processo novo e calada por uma dispensa posterior`() {
        // Processo novo: a presença nunca viu `beginDelivery` desta chave.
        presence.adoptRestored("t1:a:0")
        assertFalse(presence.isSilenced("t1:a:0", "t1"))

        presence.silence(setOf("t1"))

        assertTrue(presence.isSilenced("t1:a:0", "t1"))
        assertFalse(presence.isSilenced("t2:a:0", "t2"))
    }

    @Test
    fun `entrega refeita nao apaga o ponto de uma entrega que o processo ja conhecia`() {
        presence.beginDelivery("t1:a:0")
        presence.silence(setOf("t1"))
        presence.adoptRestored("t1:a:0")

        assertTrue(presence.isSilenced("t1:a:0", "t1"))
    }

    @Test
    fun `dispensa anterior a uma entrega nova nao cala a entrega, mesmo depois de uma refeita`() {
        presence.adoptRestored("t1:a:0")
        presence.silence(setOf("t1"))
        presence.beginDelivery("t1:b:0")
        presence.adoptRestored("t1:b:0")

        assertTrue(presence.isSilenced("t1:a:0", "t1"))
        assertFalse(presence.isSilenced("t1:b:0", "t1"))
    }
}
