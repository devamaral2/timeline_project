package app.braid.mobile.data.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.providers.CustomApiInput
import app.braid.mobile.domain.providers.CustomApiRefusedException
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.SavedCustomApi
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.SENSITIVE_DATA_CODE
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import javax.inject.Inject

/** Um 401 que a renovação não resolveu vira [ProvidersSessionExpiredException]. */
private suspend fun <T> expiring(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        if (failure.code() == HTTP_UNAUTHORIZED) throw ProvidersSessionExpiredException(failure)
        throw failure
    }

/** Os `code` das recusas próprias do cadastro (`CUSTOM_PROVIDER_LIMIT_CODE` e `CUSTOM_PROVIDER_URL_CODE`). */
private const val CUSTOM_LIMIT_CODE = "custom_provider_limit"
private const val CUSTOM_URL_CODE = "custom_provider_url"

@Serializable
private data class CustomRefusalDto(
    val code: String? = null,
    val error: String? = null,
)

/**
 * Troca as recusas do cadastro que a tela sabe explicar por `CustomApiRefusedException`; as outras falhas passam como vieram. Lê o
 * corpo da recusa uma vez só: o motivo e o texto saem dele juntos.
 */
private suspend fun <T> translatingRefusals(block: suspend () -> T): T =
    try {
        expiring(block)
    } catch (failure: HttpException) {
        val body =
            runCatching {
                BraidJson.decodeFromString(CustomRefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string())
            }.getOrNull()
        val reason =
            when {
                body?.code == CUSTOM_LIMIT_CODE -> CustomApiRefusedException.Reason.Limit
                body?.code == CUSTOM_URL_CODE -> CustomApiRefusedException.Reason.Address
                body?.code == SENSITIVE_DATA_CODE -> CustomApiRefusedException.Reason.Sensitive
                failure.code() == HTTP_NOT_FOUND -> CustomApiRefusedException.Reason.Gone
                else -> throw failure
            }
        throw CustomApiRefusedException(reason, body?.error, failure)
    }

class DefaultProvidersRepository
    @Inject
    constructor(
        private val api: ProvidersApi,
    ) : ProvidersRepository {
        override suspend fun catalog(): ProvidersCatalog = expiring { api.providers().toDomain() }

        override suspend fun defaultModel(): DefaultModel = expiring { api.defaultModel().toDomain() }

        override suspend fun setDefaultModel(choice: DefaultChoice): DefaultModel =
            expiring { api.setDefaultModel(choice.toDto()).toDomain() }

        override suspend fun freeUsage(): FreeUsage? =
            try {
                api.freeUsage().toDomain()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }

        override suspend fun createCustomApi(
            input: CustomApiInput,
            baseUrl: String,
        ): SavedCustomApi = translatingRefusals { api.createCustomProvider(input.toDto(baseUrl)).toDomain() }

        override suspend fun updateCustomApi(
            id: String,
            input: CustomApiInput,
        ): SavedCustomApi = translatingRefusals { api.updateCustomProvider(id, input.toDto()).toDomain() }

        override suspend fun removeCustomApi(id: String) = translatingRefusals { api.removeCustomProvider(id) }
    }
