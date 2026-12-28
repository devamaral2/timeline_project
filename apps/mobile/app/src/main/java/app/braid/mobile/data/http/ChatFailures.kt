package app.braid.mobile.data.http

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.request.OPEN_RUN_LIMIT_CODE
import app.braid.mobile.domain.request.SENSITIVE_DATA_CODE
import app.braid.mobile.domain.request.isModelSettingsCode
import app.braid.mobile.domain.request.isServerTextRefusal
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import retrofit2.HttpException

@Serializable
private data class RefusalBodyDto(
    val code: String? = null,
    val error: String? = null,
)

/** O corpo JSON da recusa (`code` e `error`); o texto bruto só se lê uma vez, então quem precisa dos dois lê por aqui. */
private fun refusalBody(failure: HttpException): RefusalBodyDto? =
    runCatching {
        BraidJson.decodeFromString(RefusalBodyDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
    }.getOrNull()

/** O texto da recusa por dado sensível que veio no corpo do 400 (o tipo do dado está nele); `null` para as demais. */
internal fun sensitiveRefusalText(failure: HttpException): String? {
    if (failure.code() != HTTP_BAD_REQUEST) return null
    return refusalBody(failure)?.takeIf { it.code == SENSITIVE_DATA_CODE }?.error
}

/** O texto do teto de execuções abertas que veio no corpo do 429; `null` para as demais recusas. */
internal fun openRunLimitText(failure: HttpException): String? = refusalBody(failure)?.takeIf { it.code == OPEN_RUN_LIMIT_CODE }?.error

/** O `code` que a API mandou com a recusa, se mandou. */
internal fun refusalCode(failure: HttpException): String? = refusalBody(failure)?.code

/** O código que a conversa mostra para um status HTTP (o `startFailureCode` do web). */
internal fun chatFailureOf(status: Int): ChatFailureCode =
    when (status) {
        HTTP_UNAUTHORIZED -> ChatFailureCode.SessionExpired
        HTTP_BAD_REQUEST, HTTP_UNPROCESSABLE -> ChatFailureCode.InvalidInput
        HTTP_FORBIDDEN -> ChatFailureCode.Forbidden
        HTTP_CONFLICT -> ChatFailureCode.Conflict
        HTTP_BAD_GATEWAY, HTTP_UNAVAILABLE, HTTP_GATEWAY_TIMEOUT -> ChatFailureCode.Unavailable
        else -> ChatFailureCode.ConnectionFailed
    }

/**
 * Roda a chamada e traduz o que a rede devolve em [ChatRequestException], o único erro que as telas de envio de pedido
 * (chat, barras de edição) conhecem. O erro original fica em `cause`. [explain] escreve o texto de uma recusa que só a rota
 * conhece (o status e o `code` do corpo), no lugar do texto do código; a recusa por dado sensível vale sempre primeiro.
 */
internal suspend fun <T> translatingStartFailures(
    explain: (status: Int, code: String?) -> String? = { _, _ -> null },
    block: suspend () -> T,
): T =
    try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: ChatRequestException) {
        throw failure
    } catch (failure: HttpException) {
        // O corpo só se lê uma vez: o código e o texto saem dele juntos.
        val body = refusalBody(failure)
        val sensitive = body?.takeIf { it.code == SENSITIVE_DATA_CODE && failure.code() == HTTP_BAD_REQUEST }?.error
        val code =
            when {
                sensitive != null -> ChatFailureCode.SensitiveData
                // A chave do modelo da pessoa apagada ou recusada, o modelo aposentado e os erros do uso grátis, em qualquer status.
                isModelSettingsCode(body?.code) -> ChatFailureCode.fromCode(body?.code)
                body?.code == OPEN_RUN_LIMIT_CODE -> ChatFailureCode.OpenRunLimit
                else -> chatFailureOf(failure.code())
            }
        // O fim do uso grátis, o modelo só do administrador e os pedidos demais em andamento trazem o texto do servidor.
        val refusal = sensitive ?: explain(failure.code(), body?.code) ?: body?.takeIf { isServerTextRefusal(it.code) }?.error
        throw ChatRequestException(code, failure, refusal)
    } catch (failure: Exception) {
        throw ChatRequestException(ChatFailureCode.ConnectionFailed, failure)
    }
