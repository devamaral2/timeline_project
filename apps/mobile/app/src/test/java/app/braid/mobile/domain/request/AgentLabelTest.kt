package app.braid.mobile.domain.request

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O rótulo do agente, conferido contra `agentLabel` do web (`lib/agent-chat/agent-label.ts`). */
class AgentLabelTest {
    private val cases =
        (Fixtures.json("agent-request-text").jsonObject.getValue("agentLabels") as JsonArray).map { it.jsonObject }

    @Test
    fun `the label of every case matches the web's`() {
        assertEquals(10, cases.size)
        for (case in cases) {
            val agent =
                case
                    .getValue("agent")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            val route =
                case
                    .getValue("route")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
                    ?.let(RequestRoute::fromCode)
            val expected =
                case
                    .getValue("label")
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content

            assertEquals("$agent/$route", expected, agentLabel(agent, route))
        }
    }

    @Test
    fun `each profile has its own label`() {
        assertEquals("Entidades", agentLabel("entidades"))
        assertEquals("Refeições", agentLabel("refeicoes"))
        assertEquals("E-mail e treinos", agentLabel("email"))
        assertEquals("WhatsApp", agentLabel("whatsapp"))
        assertEquals("Geral", agentLabel("geral"))
    }

    @Test
    fun `an old turn on the hermes route reads as Hermes`() {
        assertEquals("Hermes", agentLabel(null, RequestRoute.Hermes))
        assertEquals("Geral", agentLabel("geral", RequestRoute.Hermes))
    }

    @Test
    fun `a turn with a profile this app does not know still decodes and shows the value as it came`() {
        val raw = Fixtures.json("chat-open-steps").jsonObject
        val turns = (raw.getValue("turns") as JsonArray).map { JsonObject(it.jsonObject + ("agent" to JsonPrimitive("agente-novo"))) }
        val request =
            BraidJson
                .decodeFromJsonElement(
                    RequestDto.serializer(),
                    JsonObject(
                        raw + ("agent" to JsonPrimitive("agente-novo")) + ("turns" to JsonArray(turns)),
                    ),
                ).toDomain()

        assertEquals("agente-novo", request.agent)
        assertEquals(listOf("agente-novo"), agentLabelsOf(request.turns))
    }

    @Test
    fun `a request from before the field existed has no agent`() {
        val request = BraidJson.decodeFromJsonElement(RequestDto.serializer(), Fixtures.json("chat-open-steps")).toDomain()

        assertNull(request.agent)
        assertEquals(emptyList<String>(), agentLabelsOf(request.turns))
    }

    @Test
    fun `an unknown profile shows as it came and no agent shows nothing`() {
        assertEquals("agente-novo", agentLabel("agente-novo"))
        assertNull(agentLabel(null))
        assertNull(agentLabel("", RequestRoute.Steps))
    }
}
