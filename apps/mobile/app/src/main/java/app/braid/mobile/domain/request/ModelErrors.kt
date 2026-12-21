package app.braid.mobile.domain.request

// Os erros do modelo da pessoa (spec #434, #479; porte de `run-error-text.ts` e `model.dto.ts` dos contratos): a chave do
// provedor do modelo foi apagada ou recusada, ou o modelo foi aposentado. O worker escreve o erro da execução como
// `<código>: <texto>`; as telas mostram o texto e um atalho para a tela de Provedores.

const val MODEL_KEY_MISSING_CODE = "model_key_missing"
const val MODEL_KEY_REFUSED_CODE = "model_key_refused"
const val MODEL_RETIRED_CODE = "model_retired"

private val MODEL_ERROR_CODES = listOf(MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE)

/** O código e o texto próprio de um erro do modelo da pessoa: é o que as telas transformam em atalho. */
data class ModelErrorRun(
    val code: String,
    val text: String,
)

/** O erro de execução que o worker escreveu como `<código>: <texto>` para um erro do modelo da pessoa; `null` nos demais. */
fun agentRunModelError(error: String?): ModelErrorRun? {
    if (error.isNullOrEmpty()) return null
    for (code in MODEL_ERROR_CODES) {
        val prefix = "$code:"
        if (error.startsWith(prefix)) return ModelErrorRun(code, error.removePrefix(prefix).trim())
    }
    return null
}

/** O código é de um erro do modelo da pessoa, que leva ao atalho para Configurações. */
fun isModelSettingsCode(code: String?): Boolean = code != null && code in MODEL_ERROR_CODES
