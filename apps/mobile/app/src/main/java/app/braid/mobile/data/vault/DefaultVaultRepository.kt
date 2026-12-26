package app.braid.mobile.data.vault

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_TOO_MANY_REQUESTS
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.http.HTTP_UNAVAILABLE
import app.braid.mobile.data.http.refusedInput
import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultInvalidKeyException
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultOverview
import app.braid.mobile.domain.vault.VaultRateLimitException
import app.braid.mobile.domain.vault.VaultRepository
import app.braid.mobile.domain.vault.VaultSessionExpiredException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.HttpException
import javax.inject.Inject
import kotlin.math.ceil

/** O `code` do 503 de quando o par do vault não está configurado (`VAULT_NOT_READY_CODE`). */
private const val VAULT_NOT_READY_CODE = "vault_not_ready"

@Serializable
private data class VaultRefusalDto(
    val code: String? = null,
    val retryAfterSeconds: Double? = null,
)

private fun refusal(failure: HttpException): VaultRefusalDto? =
    runCatching {
        BraidJson.decodeFromString(VaultRefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
    }.getOrNull()

/** Um 401 que a renovação não resolveu vira [VaultSessionExpiredException]. */
private suspend fun <T> expiring(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        if (failure.code() == HTTP_UNAUTHORIZED) throw VaultSessionExpiredException(failure)
        throw failure
    }

class DefaultVaultRepository
    @Inject
    constructor(
        private val api: VaultApi,
    ) : VaultRepository {
        override suspend fun list(): VaultOverview = expiring { api.list().toDomain() }

        override suspend fun save(
            name: String,
            value: String,
        ): VaultEntry =
            try {
                expiring { api.save(name, buildJsonObject { put("value", value) }).toDomain() }
            } catch (failure: HttpException) {
                throw translated(failure)
            }

        override suspend fun delete(name: String) = expiring { api.delete(name) }

        private fun translated(failure: HttpException): Exception =
            when {
                failure.code() == HTTP_TOO_MANY_REQUESTS -> {
                    val wait = refusal(failure)?.retryAfterSeconds?.takeIf { it.isFinite() && it > 0 }
                    VaultRateLimitException(wait?.let { ceil(it).toLong() }, failure)
                }
                failure.code() == HTTP_UNAVAILABLE && refusal(failure)?.code == VAULT_NOT_READY_CODE ->
                    VaultNotReadyException(failure)
                refusedInput(failure.code()) -> VaultInvalidKeyException(failure)
                else -> failure
            }
    }
