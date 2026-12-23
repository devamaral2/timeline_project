package app.braid.mobile.domain.request

import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Os erros do modelo da pessoa (spec #434, #483): o texto e o código da execução e os códigos que levam a "Modelos e agentes". */
class ModelErrorsFixturesTest {
    private fun cases(function: String) = fixtureCases("model-errors", function)

    @Test
    fun `the code and the text of a run error are the ones of the web`() {
        for (case in cases("agentRunModelError")) {
            val error = case.string(0)
            val expected = case.result
            val actual = agentRunModelError(error)
            if (expected is JsonNull) {
                assertNull(case.toString(), actual)
            } else {
                assertEquals(
                    case.toString(),
                    expected.jsonObject
                        .getValue("code")
                        .jsonPrimitive.content,
                    actual?.code,
                )
                assertEquals(
                    case.toString(),
                    expected.jsonObject
                        .getValue("text")
                        .jsonPrimitive.content,
                    actual?.text,
                )
            }
        }
    }

    @Test
    fun `the text of a failed run is the one of the web, and the raw error stays when nothing explains it`() {
        for (case in cases("agentRunErrorText")) {
            val error = case.string(0)
            if (case.result is JsonNull) continue
            assertEquals(case.toString(), case.resultString, agentRunErrorText(error))
        }
    }

    @Test
    fun `the model codes and the free usage codes lead to the shortcut for the providers`() {
        for (case in cases("isModelSettingsFailure")) {
            val code =
                case.args[0]
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals(case.toString(), case.resultBoolean, isModelSettingsCode(code))
        }
    }
}
