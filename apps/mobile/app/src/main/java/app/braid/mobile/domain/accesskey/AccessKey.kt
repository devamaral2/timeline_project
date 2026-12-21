package app.braid.mobile.domain.accesskey

import java.time.Instant

/** O nome de uma chave, no máximo (`ACCESS_KEY_NAME_MAX_LENGTH` do contrato). */
const val ACCESS_KEY_NAME_MAX_LENGTH = 80

/** Uma chave de acesso como a lista a mostra: nunca a chave inteira. */
data class AccessKey(
    val id: String,
    val name: String,
    val lastFour: String,
    val createdAt: Instant,
    /** `null` quando não vence. */
    val expiresAt: Instant?,
    /** `null` quando nunca foi usada. */
    val lastUsedAt: Instant?,
)

/** A resposta da criação: o único momento em que a chave inteira existe. */
data class CreatedAccessKey(
    val summary: AccessKey,
    val key: String,
) {
    override fun toString(): String = "CreatedAccessKey(${summary.id}, chave oculta)"
}

/** As três rotas de chaves de acesso do Auth, todas com a sessão da pessoa. */
interface AccessKeyRepository {
    suspend fun list(): List<AccessKey>

    /** [expiresAt] `null` cria uma chave que não vence. */
    suspend fun create(
        name: String,
        expiresAt: Instant?,
    ): CreatedAccessKey

    suspend fun revoke(id: String)
}

/** O limite de criação de chaves foi atingido; [retryAfterSeconds] diz quanto esperar, quando o Auth o manda. */
class AccessKeyLimitException(
    val retryAfterSeconds: Long?,
    cause: Throwable,
) : Exception(cause)

class AccessKeySessionExpiredException(
    cause: Throwable,
) : Exception(cause)
