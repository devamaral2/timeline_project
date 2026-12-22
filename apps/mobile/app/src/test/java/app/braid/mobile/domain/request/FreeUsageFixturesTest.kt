package app.braid.mobile.domain.request

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.FreeUsageDto
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.chat.ModelTab
import app.braid.mobile.domain.chat.modelRows
import app.braid.mobile.domain.chat.providerOf
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** O uso grátis (spec #436, #494): o que o servidor diz, os textos e as funções contra o que o web devolveu. */
class FreeUsageFixturesTest {
    private val texts = Fixtures.json("free-usage-texts").jsonObject

    private fun usage(name: String): FreeUsage =
        BraidJson.decodeFromString(FreeUsageDto.serializer(), Fixtures.text("free-usage-$name")).toDomain()

    private fun options(name: String): ModelOptions =
        checkNotNull(BraidJson.decodeFromString(ModelOptionsDto.serializer(), Fixtures.text("free-options-$name")).toDomain())

    private fun JsonElement.text(): String = jsonPrimitive.content

    private fun JsonElement.nullable(): String? = if (this is JsonNull) null else text()

    private fun cases(name: String): JsonArray = texts.getValue(name).jsonArray

    @Test
    fun `the three answers of the server are read`() {
        assertEquals(FreeUsage.Limited("~deepseek/deepseek-flash-latest", 3, 10, 7), usage("some"))
        assertEquals(FreeUsage.Limited("~deepseek/deepseek-flash-latest", 10, 10, 0), usage("spent"))
        assertEquals(FreeUsage.Unlimited("~deepseek/deepseek-flash-latest"), usage("unlimited"))
        assertEquals(FreeUsage.Off, usage("off"))
    }

    @Test
    fun `a status the app does not know, or a limited one without its numbers, reads as no free usage`() {
        assertEquals(FreeUsage.Off, FreeUsageDto("sorteio", model = "x").toDomain())
        assertEquals(FreeUsage.Off, FreeUsageDto("limited", model = "x", used = 1).toDomain())
        assertEquals(FreeUsage.Off, FreeUsageDto("unlimited").toDomain())
    }

    @Test
    fun `the options carry the free provider and what remains`() {
        val free = options("only")
        assertEquals(FREE_PROVIDER, free.providers.single().id)
        assertEquals("Grátis", free.providers.single().name)
        assertEquals(FREE_PROVIDER, free.default.provider)
        assertEquals(usage("some"), free.free)
        assertEquals(ModelProvider.Anthropic, options("with-key").default.provider)
        assertEquals(usage("unlimited"), options("admin").free)
        assertEquals(2, options("admin").providerOf(FREE_PROVIDER)?.models?.size)
        // Sem o provedor `free` o saldo ainda vem, para o chat saber que acabou.
        assertNull(options("spent-with-key").providerOf(FREE_PROVIDER))
        assertEquals(usage("spent"), options("spent-with-key").free)
    }

    @Test
    fun `options without the free field have no free usage`() {
        val options = checkNotNull(BraidJson.decodeFromString(ModelOptionsDto.serializer(), Fixtures.text("chat-model-options")).toDomain())
        assertNull(options.free)
    }

    @Test
    fun `the plain texts are the ones of the web`() {
        val plain = texts.getValue("plain").jsonObject
        assertEquals(plain.getValue("title").text(), FreeUsageTexts.TITLE)
        assertEquals(plain.getValue("intro").text(), FreeUsageTexts.INTRO)
        assertEquals(plain.getValue("available").text(), FreeUsageTexts.AVAILABLE)
        assertEquals(plain.getValue("unlimited").text(), FreeUsageTexts.UNLIMITED)
        assertEquals(plain.getValue("connect").text(), FreeUsageTexts.CONNECT)
        assertEquals(plain.getValue("badgeAvailable").text(), FreeUsageTexts.BADGE_AVAILABLE)
        assertEquals(plain.getValue("badgeSpent").text(), FreeUsageTexts.BADGE_SPENT)
        assertEquals(plain.getValue("badgeUnlimited").text(), FreeUsageTexts.BADGE_UNLIMITED)
        assertEquals(plain.getValue("rowUnlimited").text(), FreeUsageTexts.ROW_UNLIMITED)
        assertEquals(plain.getValue("chatOff").text(), FreeUsageTexts.CHAT_OFF)
    }

    @Test
    fun `the texts with numbers are the ones of the web`() {
        for (case in cases("used")) {
            val args =
                case.jsonObject
                    .getValue("args")
                    .jsonArray
                    .map { it.text().toInt() }
            assertEquals(case.toString(), case.jsonObject.getValue("result").text(), FreeUsageTexts.used(args[0], args[1], args[2]))
        }
        for (case in cases("spent")) {
            val limit =
                case.jsonObject
                    .getValue("args")
                    .jsonArray[0]
                    .text()
                    .toInt()
            assertEquals(case.toString(), case.jsonObject.getValue("result").text(), FreeUsageTexts.spent(limit))
        }
        for (case in cases("rowRemaining")) {
            val remaining =
                case.jsonObject
                    .getValue("args")
                    .jsonArray[0]
                    .text()
                    .toInt()
            assertEquals(case.toString(), case.jsonObject.getValue("result").text(), FreeUsageTexts.rowRemaining(remaining))
        }
        for (case in cases("chatOffSpent")) {
            val limit =
                case.jsonObject
                    .getValue("args")
                    .jsonArray[0]
                    .text()
                    .toInt()
            assertEquals(case.toString(), case.jsonObject.getValue("result").text(), FreeUsageTexts.chatOffSpent(limit))
        }
    }

    @Test
    fun `the section of the providers screen reads as the web reads it`() {
        for (case in cases("view")) {
            val name = case.jsonObject.getValue("name").text()
            val expected = case.jsonObject.getValue("result")
            val actual = freeUsageView(usage(name))
            if (expected is JsonNull) {
                assertNull(name, actual)
                continue
            }
            assertNotNull(name, actual)
            val view = expected.jsonObject
            assertEquals(name, view.getValue("state").text(), actual?.state?.name?.lowercase())
            assertEquals(name, view.getValue("tone").text(), actual?.tone?.name?.lowercase())
            assertEquals(name, view.getValue("badge").text(), actual?.badge)
            assertEquals(name, view.getValue("text").text(), actual?.text)
            assertEquals(name, view["hint"]?.nullable(), actual?.hint)
            assertEquals(name, view["used"]?.text()?.toInt(), actual?.used)
            assertEquals(name, view["limit"]?.text()?.toInt(), actual?.limit)
        }
    }

    @Test
    fun `the row of the picker says what remains next to the free model only`() {
        val byName =
            mapOf(
                "free-only" to "only",
                "with-key" to "with-key",
                "last" to "last",
                "admin" to "admin",
                "spent" to "spent-with-key",
            )
        for (case in cases("rowNote")) {
            val name = case.jsonObject.getValue("name").text()
            val provider = ModelProvider(case.jsonObject.getValue("provider").text())
            val model = case.jsonObject.getValue("model").text()
            val source =
                when (name) {
                    "admin-other-model" -> options("admin")
                    "other-provider", "same-model-other-provider" -> options("with-key")
                    else -> options(checkNotNull(byName[name]))
                }
            assertEquals(name, case.jsonObject.getValue("result").nullable(), freeRowText(source, provider, model))
        }
    }

    @Test
    fun `the free model row carries what remains and the others have no text`() {
        val free = options("with-key")
        val selection = free.default
        val rows = modelRows(free, emptyList(), selection, ModelTab.OfProvider(FREE_PROVIDER), "")
        assertEquals(listOf("restam 7"), rows.map { it.remainingText })
        val anthropic = modelRows(free, emptyList(), selection, ModelTab.OfProvider(ModelProvider.Anthropic), "")
        assertEquals(listOf<String?>(null), anthropic.map { it.remainingText })
        // Sem o uso grátis nas opções, nenhuma linha tem nota.
        val plain = checkNotNull(BraidJson.decodeFromString(ModelOptionsDto.serializer(), Fixtures.text("chat-model-options")).toDomain())
        assertEquals(
            emptyList<String?>(),
            modelRows(plain, emptyList(), plain.default, ModelTab.Favorites, "").mapNotNull { it.remainingText },
        )
    }

    @Test
    fun `the notice of the chat without providers talks about the free usage only when it ran out`() {
        for (case in cases("chatOff")) {
            val free = case.jsonObject.getValue("free")
            val actual = if (free is JsonNull) null else BraidJson.decodeFromJsonElement(FreeUsageDto.serializer(), free).toDomain()
            assertEquals(case.toString(), case.jsonObject.getValue("result").text(), chatOffText(actual))
        }
    }
}
