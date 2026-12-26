package app.braid.mobile.domain.chat

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os textos do chat local (ADR 0032) são os do web (`lib/tasks/local-chat.ts`): o nome de quem respondeu e a explicação do campo desligado. */
class LocalChatTextTest {
    private val web = Fixtures.json("local-chat-text").jsonObject

    @Test
    fun `the name of who answered is the web's, by program or by the local model`() {
        web.getValue("names").jsonArray.map { it.jsonObject }.forEach { case ->
            val local =
                case["local"]?.jsonObject?.let {
                    LocalResponder(it.getValue("program").jsonPrimitive.content, it["model"]?.jsonPrimitive?.content)
                }
            assertEquals("$case", case.getValue("name").jsonPrimitive.content, localName(local))
        }
    }

    @Test
    fun `the explanation of the disabled field is the web's`() {
        assertEquals(web.getValue("readOnlyText").jsonPrimitive.content, LOCAL_READ_ONLY_TEXT)
    }
}
