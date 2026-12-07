package app.braid.mobile.domain.chat

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os textos do chat local (ADR 0032) são os do web (`lib/tasks/local-chat.ts`): a rota e a explicação do campo desligado. */
class LocalChatTextTest {
    private val web = Fixtures.json("local-chat-text").jsonObject

    @Test
    fun `the route name is the web's`() {
        assertEquals(web.getValue("routeName").jsonPrimitive.content, LOCAL_ROUTE_NAME)
    }

    @Test
    fun `the explanation of the disabled field is the web's`() {
        assertEquals(web.getValue("readOnlyText").jsonPrimitive.content, LOCAL_READ_ONLY_TEXT)
    }
}
