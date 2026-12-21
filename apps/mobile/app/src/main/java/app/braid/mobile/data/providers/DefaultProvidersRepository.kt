package app.braid.mobile.data.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.http.refusedInput
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.ProviderChoiceRefusedException
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.providers.RouterChoice
import app.braid.mobile.domain.providers.RouterModel
import app.braid.mobile.domain.request.FreeUsage
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import javax.inject.Inject

@Serializable
private data class RefusalDto(
    val code: String? = null,
)

/** O `code` do corpo da recusa (`model_key_missing`, `model_retired`…), quando o corpo é JSON e traz um. */
private fun refusalCode(failure: HttpException): String? =
    runCatching {
        BraidJson.decodeFromString(RefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string()).code
    }.getOrNull()

/** Um 401 que a renovação não resolveu vira [ProvidersSessionExpiredException]. */
private suspend fun <T> expiring(block: suspend () -> T): T =
    try {
        block()
    } catch (failure: HttpException) {
        if (failure.code() == HTTP_UNAUTHORIZED) throw ProvidersSessionExpiredException(failure)
        throw failure
    }

/** Uma recusa da entrada (400 ou 422) leva o `code` que a API mandou; o resto segue como falha comum. */
private suspend fun <T> refusing(block: suspend () -> T): T =
    try {
        expiring(block)
    } catch (failure: HttpException) {
        if (refusedInput(failure.code())) throw ProviderChoiceRefusedException(refusalCode(failure), failure)
        throw failure
    }

class DefaultProvidersRepository
    @Inject
    constructor(
        private val api: ProvidersApi,
    ) : ProvidersRepository {
        override suspend fun catalog(): ProvidersCatalog = expiring { api.providers().toDomain() }

        override suspend fun defaultModel(): DefaultModel = expiring { api.defaultModel().toDomain() }

        override suspend fun setDefaultModel(choice: DefaultChoice): DefaultModel =
            refusing { api.setDefaultModel(choice.toDto()).toDomain() }

        override suspend fun routerModel(): RouterModel = expiring { api.routerModel().toDomain() }

        override suspend fun setRouterModel(choice: RouterChoice): RouterModel = refusing { api.setRouterModel(choice.toDto()).toDomain() }

        override suspend fun clearRouterModel(): RouterModel = expiring { api.clearRouterModel().toDomain() }

        override suspend fun freeUsage(): FreeUsage? =
            try {
                api.freeUsage().toDomain()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
    }
