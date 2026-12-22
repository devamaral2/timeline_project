package app.braid.mobile.domain.request

import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import org.junit.Assert.assertEquals
import org.junit.Test

/** O porte de `prompt-injection.ts`, com entradas e saídas geradas pelas funções dos contratos. */
class PromptInjectionTest {
    @Test
    fun `the raw error of a run stopped by injection becomes the reason, without the code`() {
        fixtureCases("prompt-injection", "runText").forEach { case ->
            val expected = case.result.takeUnless { it is JsonNull }?.let { case.resultString }
            assertEquals(case.toString(), expected, promptInjectionRunText(case.string(0)))
        }
    }

    @Test
    fun `the screens of a run translate both refusals and keep any other error`() {
        assertEquals("motivo", agentRunErrorText("prompt_injection: motivo"))
        assertEquals(sensitiveDataSavedText("cpf"), agentRunErrorText("sensitive_data: the request carries a sensitive value (cpf)"))
        assertEquals("sem modelo", agentRunErrorText("sem modelo"))
    }
}
