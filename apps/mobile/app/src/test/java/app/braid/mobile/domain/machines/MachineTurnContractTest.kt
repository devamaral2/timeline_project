package app.braid.mobile.domain.machines

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.machines.MachineDto
import app.braid.mobile.data.machines.MachineTurnAcceptedDto
import app.braid.mobile.data.machines.MachineTurnBodyDto
import app.braid.mobile.data.machines.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * O turno pedido ao computador (ADR 0093) contra o que o contrato e `lib/machines/local-turn.ts` do web devolveram: o corpo do
 * envio, a resposta, o texto de cada recusa, o modelo em que a conversa continua e os textos, pelas fixtures `machine-turn-*`.
 */
class MachineTurnContractTest {
    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    @Test
    fun `the body of the first send and of the next one are the ones of the contract, without nulls`() {
        val input = Fixtures.json("machine-turn-input").jsonObject
        val first = input.getValue("first").jsonObject
        val next = input.getValue("next").jsonObject

        assertEquals(
            first.toString(),
            BraidJson.encodeToString(
                MachineTurnBodyDto.serializer(),
                MachineTurnBodyDto(first.text("id"), first.text("modelId"), first.text("message")),
            ),
        )
        assertEquals(
            next.toString(),
            BraidJson.encodeToString(
                MachineTurnBodyDto.serializer(),
                MachineTurnBodyDto(next.text("id"), next.text("modelId"), next.text("message"), next.text("sessionId")),
            ),
        )
    }

    @Test
    fun `the answer says if the turn was opened now or was already there`() {
        val answers = Fixtures.json("machine-turn-accepted").jsonObject
        for ((name, created) in listOf("created" to true, "resent" to false, "next" to true)) {
            val told = answers.getValue(name).jsonObject
            val read = BraidJson.decodeFromJsonElement(MachineTurnAcceptedDto.serializer(), told)
            assertEquals(name, told.text("requestId"), read.requestId)
            assertEquals(name, told.text("turnId"), read.turnId)
            assertEquals(name, created, read.created)
        }
    }

    @Test
    fun `each refusal has the text of the web, and the ones that are not of the conversation have none`() {
        val errors = Fixtures.json("machine-turn-errors").jsonObject
        assertEquals(errors.getValue("codes").jsonArray.map { it.jsonPrimitive.content }, MachineTurnRefusal.entries.map { it.code })
        val messages = errors.getValue("messages").jsonObject
        for (refusal in MachineTurnRefusal.entries) assertEquals(refusal.code, messages.text(refusal.code), refusal.text)
        for (case in errors.getValue("texts").jsonArray.map { it.jsonObject }) {
            val actual =
                MachineTurnTexts.refusal(
                    case
                        .getValue("status")
                        .jsonPrimitive.content
                        .toInt(),
                    case.textOrNull("code"),
                )
            assertEquals(case.text("name"), case.textOrNull("text"), actual)
        }
        assertNull(MachineTurnTexts.refusal(409, null))
    }

    @Test
    fun `the conversation continues on the ready model of that computer by the name of the last turn, or only reads`() {
        val told = Fixtures.json("machine-turn-target").jsonObject
        val machines = told.getValue("machines").jsonArray.map { BraidJson.decodeFromJsonElement(MachineDto.serializer(), it).toDomain() }
        for (case in told.getValue("cases").jsonArray.map { it.jsonObject }) {
            val target = localTargetByName(machines, case.text("machineId"), case.textOrNull("model"))
            val expected = case["target"]?.takeUnless { it is JsonNull }?.jsonObject
            val name = case.text("name") + " " + case.textOrNull("model")
            if (expected == null) {
                assertNull(name, target)
            } else {
                assertEquals(name, expected.text("machineId"), target?.machineId)
                assertEquals(name, expected.text("modelId"), target?.modelId)
                assertEquals(name, expected.text("name"), target?.name)
            }
        }
    }

    @Test
    fun `the texts of the chat with the computer are the ones of the web`() {
        val texts = Fixtures.json("machine-turn-texts").jsonObject
        assertEquals(texts.text("note"), MachineTurnTexts.LOCAL_CHAT_HINT)
        assertEquals(texts.text("pickerChoosable"), ComputerModelTexts.PICKER_CHOOSABLE)
        assertEquals(texts.getValue("samples").jsonObject.text("pending"), MachineTurnTexts.pending("Bonsai 2 9B"))
    }
}
