package app.braid.mobile.ui.connections

import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os textos da chave de um serviço sem login são os do web. */
class ServiceKeyTextsTest {
    private val web = Fixtures.json("connections-service-key-texts").jsonObject

    private fun web(name: String): String = web.getValue(name).jsonPrimitive.content

    @Test
    fun `the texts are the ones of the web`() {
        assertEquals(web("title"), ServiceKeyTexts.TITLE)
        assertEquals(web("dialogTitle"), ServiceKeyTexts.dialogTitle("Exa"))
        assertEquals(web("optional"), ServiceKeyTexts.optional("Endereço"))
        assertEquals(web("placeholder"), ServiceKeyTexts.PLACEHOLDER)
        assertEquals(web("getKey"), ServiceKeyTexts.getKey("Exa"))
        assertEquals(web("save"), ServiceKeyTexts.SAVE)
        assertEquals(web("saving"), ServiceKeyTexts.SAVING)
        assertEquals(web("cancel"), ServiceKeyTexts.CANCEL)
        assertEquals(web("saved"), ServiceKeyTexts.saved("Exa"))
        assertEquals(web("rejected"), ServiceKeyTexts.REJECTED)
        assertEquals(web("failed"), ServiceKeyTexts.FAILED)
    }

    @Test
    fun `the help says where the key stays, and what it does not change`() {
        assertEquals(web("help"), ServiceKeyTexts.help("serpapi", hasAccount = false))
        assertEquals("${web("help")} ${web("anotherAccount")}", ServiceKeyTexts.help("serpapi", hasAccount = true))
        val search = web.getValue("searchServices").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("exa", "firecrawl"), search)
        search.forEach { assertEquals("${web("help")} ${web("searchHint")}", ServiceKeyTexts.help(it, hasAccount = false)) }
    }
}
