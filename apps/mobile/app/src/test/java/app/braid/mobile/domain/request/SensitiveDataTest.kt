package app.braid.mobile.domain.request

import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** O porte de `sensitive-data.ts`, com entradas e saídas geradas pelas funções dos contratos. */
class SensitiveDataTest {
    @Test
    fun `the text of each kind is the one of the contract`() {
        fixtureCases("sensitive-data", "text").forEach { assertEquals(it.toString(), it.resultString, sensitiveDataText(it.string(0))) }
    }

    @Test
    fun `the text after the send is the one of the contract and says the text stayed in the conversation`() {
        fixtureCases("sensitive-data", "savedText").forEach {
            assertEquals(it.toString(), it.resultString, sensitiveDataSavedText(it.string(0)))
        }
    }

    @Test
    fun `only the refusal of the worker is translated from the raw error of a run`() {
        fixtureCases("sensitive-data", "runText").forEach { case ->
            val expected = case.result.takeUnless { it is kotlinx.serialization.json.JsonNull }?.let { case.resultString }
            assertEquals(case.toString(), expected, sensitiveDataRunText(case.string(0)))
        }
    }

    @Test
    fun `the button that sends it anyway says what the web says`() {
        assertEquals(
            Fixtures
                .json("sensitive-data")
                .jsonObject
                .getValue("sendAnyway")
                .jsonPrimitive.content,
            SENSITIVE_DATA_SEND_ANYWAY,
        )
    }

    @Test
    fun `the refused text goes back to the field, before what was typed meanwhile`() {
        assertEquals("a senha", restoreRefused("", "a senha"))
        assertEquals("a senha e mais", restoreRefused("e mais", "a senha"))
    }
}
