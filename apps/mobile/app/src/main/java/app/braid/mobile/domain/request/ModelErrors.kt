package app.braid.mobile.domain.request

// Os erros do modelo da pessoa (spec #434, #479) e do uso grátis (spec #436, #494); porte de `run-error-text.ts` e
// `model.dto.ts` dos contratos: a chave do provedor do modelo foi apagada ou recusada, o modelo foi aposentado, a chave está sem crédito, o modelo
// parou por falta de espaço, o computador do modelo não respondeu ou não gerou, o total grátis
// acabou, o pedido grátis chegou ao teto de passos, o app está sem a chave grátis ou o modelo é só do administrador. O worker
// escreve o erro da execução como `<código>: <texto>`; as telas mostram o texto e um atalho para a página "Provedores".

const val MODEL_KEY_MISSING_CODE = "model_key_missing"
const val MODEL_KEY_REFUSED_CODE = "model_key_refused"
const val MODEL_RETIRED_CODE = "model_retired"
const val MODEL_NO_CREDIT_CODE = "model_no_credit"
const val MODEL_NO_ROOM_CODE = "model_no_room"

/** O computador do modelo escolhido não respondeu, ou não gerou (`machine-generations.ts` do contrato). */
const val MACHINE_OFFLINE_CODE = "machine_offline"
const val MACHINE_FAILED_CODE = "machine_failed"
const val FREE_LIMIT_REACHED_CODE = "free_limit_reached"
const val FREE_STEP_LIMIT_CODE = "free_step_limit"
const val FREE_UNAVAILABLE_CODE = "free_unavailable"
const val ADMIN_ONLY_MODEL_CODE = "admin_only_model"

/** O `429` de quem já tem execuções abertas demais (na fila ou rodando); não é um erro do modelo nem leva a "Provedores". */
const val OPEN_RUN_LIMIT_CODE = "open_run_limit"

private val MODEL_ERROR_CODES =
    listOf(
        MODEL_KEY_MISSING_CODE,
        MODEL_KEY_REFUSED_CODE,
        MODEL_RETIRED_CODE,
        MODEL_NO_CREDIT_CODE,
        MODEL_NO_ROOM_CODE,
        MACHINE_OFFLINE_CODE,
        MACHINE_FAILED_CODE,
        FREE_LIMIT_REACHED_CODE,
        FREE_STEP_LIMIT_CODE,
        FREE_UNAVAILABLE_CODE,
        ADMIN_ONLY_MODEL_CODE,
    )

private val SERVER_TEXT_REFUSALS = listOf(FREE_LIMIT_REACHED_CODE, ADMIN_ONLY_MODEL_CODE, OPEN_RUN_LIMIT_CODE)

/**
 * As recusas que o servidor escreve para a pessoa ler já na criação do pedido (`SERVER_TEXT_REFUSALS` do web): o fim do uso
 * grátis, com o total, o modelo do app que só o administrador usa e os pedidos demais em andamento. O texto do corpo vale no
 * lugar do texto do código.
 */
fun isServerTextRefusal(code: String?): Boolean = code != null && code in SERVER_TEXT_REFUSALS

/** O código e o texto próprio de um erro do modelo da pessoa ou do uso grátis: é o que as telas transformam em atalho. */
data class ModelErrorRun(
    val code: String,
    val text: String,
)

/** O erro de execução que o worker escreveu como `<código>: <texto>` para um erro do modelo ou do uso grátis; `null` nos demais. */
fun agentRunModelError(error: String?): ModelErrorRun? {
    if (error.isNullOrEmpty()) return null
    for (code in MODEL_ERROR_CODES) {
        val prefix = "$code:"
        if (error.startsWith(prefix)) return ModelErrorRun(code, error.removePrefix(prefix).trim())
    }
    return null
}

/** O código é de um erro do modelo da pessoa ou do uso grátis, que leva ao atalho para Configurações. */
fun isModelSettingsCode(code: String?): Boolean = code != null && code in MODEL_ERROR_CODES
