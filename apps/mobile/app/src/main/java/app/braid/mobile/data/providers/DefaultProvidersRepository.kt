package app.braid.mobile.data.providers

import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import app.braid.mobile.domain.request.FreeUsage
import kotlinx.coroutines.CancellationException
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
    }
