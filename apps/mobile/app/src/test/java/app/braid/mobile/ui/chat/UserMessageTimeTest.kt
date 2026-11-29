package app.braid.mobile.ui.chat

import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** A linha em cima da fala da pessoa, conferida contra o que `userMessageMeta` (`user-message-time.ts`) devolveu. */
class UserMessageTimeTest {
    private fun messageOf(element: JsonElement): ChatMessage {
        val message = element.jsonObject
        val id = message.getValue("id").jsonPrimitive.content
        return when (message.getValue("role").jsonPrimitive.content) {
            "user" ->
                ChatMessage.User(
                    id,
                    message.getValue("text").jsonPrimitive.content,
                    at = message["at"]?.jsonPrimitive?.content?.let(Instant::parse),
                )
            else -> ChatMessage.Assistant(id, message.getValue("text").jsonPrimitive.content)
        }
    }

    @Test
    fun `the time line is on the first message and after 10 minutes, with the date when the day changed, like the web`() {
        for (case in fixtureCases("chat-functions", "userMessageMeta")) {
            val expected = case.result.jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(case.toString(), expected, userMessageMeta(case.args[0].jsonArray.map(::messageOf)))
        }
    }
}
