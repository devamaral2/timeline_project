package app.braid.mobile.data.http

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.request.SENSITIVE_DATA_CODE
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import retrofit2.HttpException

@Serializable
private data class SensitiveRefusalDto(
    val code: String? = null,
    val error: String? = null,
)

/** O texto da recusa por dado sensível que veio no corpo do 400 (o tipo do dado está nele); `null` para as demais. */
internal fun sensitiveRefusalText(failure: HttpException): String? {
    if (failure.code() != HTTP_BAD_REQUEST) return null
    return runCatching {
        val body = checkNotNull(failure.response()?.errorBody()).string()
        BraidJson.decodeFromString(SensitiveRefusalDto.serializer(), body).takeIf { it.code == SENSITIVE_DATA_CODE }?.error
    }.getOrNull()
}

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
 * (chat, barras de edição) conhecem. O erro original fica em `cause`.
 */
internal suspend fun <T> translatingStartFailures(block: suspend () -> T): T =
    try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: ChatRequestException) {
        throw failure
    } catch (failure: HttpException) {
        val refusal = sensitiveRefusalText(failure)
        val code = if (refusal != null) ChatFailureCode.SensitiveData else chatFailureOf(failure.code())
        throw ChatRequestException(code, failure, refusal)
    } catch (failure: Exception) {
        throw ChatRequestException(ChatFailureCode.ConnectionFailed, failure)
    }
