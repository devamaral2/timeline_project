package app.braid.mobile.domain.thread

import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** A janela, o `#n` e o tipo da conversa de leitura conferidos contra `lib/threads/thread-conversation.ts` (fixture `thread-conversation-model`). */
class ThreadConversationModelTest {
    private val model = Fixtures.json("thread-conversation-model").jsonObject

    @Test
    fun `the page size and the window are the web's, anchor included`() {
        assertEquals(
            model
                .getValue("pageSize")
                .jsonPrimitive.content
                .toInt(),
            CONVERSATION_PAGE_SIZE,
        )
        model.getValue("windows").jsonArray.map { it.jsonObject }.forEach { case ->
            val anchor =
                case
                    .getValue("anchorIndex")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
                    ?.toInt()
            assertEquals(
                "$case",
                case
                    .getValue("start")
                    .jsonPrimitive.content
                    .toInt(),
                conversationStart(
                    case
                        .getValue("total")
                        .jsonPrimitive.content
                        .toInt(),
                    case
                        .getValue("pages")
                        .jsonPrimitive.content
                        .toInt(),
                    anchor,
                ),
            )
        }
    }

    @Test
    fun `the block number counts the runs the API did not return`() {
        model.getValue("numbers").jsonArray.map { it.jsonObject }.forEach { case ->
            assertEquals(
                "$case",
                case
                    .getValue("number")
                    .jsonPrimitive.content
                    .toInt(),
                blockNumber(
                    case
                        .getValue("runCount")
                        .jsonPrimitive.content
                        .toInt(),
                    case
                        .getValue("loaded")
                        .jsonPrimitive.content
                        .toInt(),
                    case
                        .getValue("index")
                        .jsonPrimitive.content
                        .toInt(),
                ),
            )
        }
    }

    @Test
    fun `the kind line and who reads are the web's`() {
        model.getValue("kinds").jsonArray.map { it.jsonObject }.forEach { case ->
            val kind = case.getValue("kind").jsonPrimitive.content
            val runKinds = case.getValue("runKinds").jsonArray.map { it.jsonPrimitive.content }
            val local =
                case["local"]?.jsonObject?.let {
                    LocalResponder(it.getValue("program").jsonPrimitive.content, it["model"]?.jsonPrimitive?.content)
                }
            assertEquals("$case", case.getValue("label").jsonPrimitive.content, threadKindLabel(kind, runKinds, local))
            assertEquals(
                "$case",
                case
                    .getValue("reads")
                    .jsonPrimitive.content
                    .toBoolean(),
                opensReading(kind),
            )
        }
    }
}
