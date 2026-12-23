package app.braid.mobile.domain.request

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O limite da mensagem do chat e o aviso do corte, iguais aos do contrato e do web (fixtures geradas). */
class ChatTextTest {
    private val contract = Fixtures.json("chat-text-limit").jsonObject
    private val max = contract.getValue("maxLength").jsonPrimitive.int
    private val notice = contract.getValue("cutNotice").jsonPrimitive.content

    @Test
    fun `the field shows up to the limit of the contract and says it cut in the words of the web`() {
        val kept = keepChatText("a".repeat(max) + "fim da tabela")

        assertEquals("a".repeat(max), shownChatText(kept))
        assertEquals(notice, chatTextCutNotice(kept))
    }

    @Test
    fun `a text that fits has no notice`() {
        val kept = keepChatText("a".repeat(max))

        assertEquals(max, shownChatText(kept).length)
        assertNull(chatTextCutNotice(kept))
    }
}
