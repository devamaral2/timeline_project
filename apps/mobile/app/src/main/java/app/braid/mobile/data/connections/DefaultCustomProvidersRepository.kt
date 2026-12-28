package app.braid.mobile.data.connections

import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.http.refusalCode
import app.braid.mobile.domain.connections.CustomProvider
import app.braid.mobile.domain.connections.CustomProviderInput
import app.braid.mobile.domain.connections.CustomProviderRefusedException
import app.braid.mobile.domain.connections.CustomProvidersOverview
import app.braid.mobile.domain.connections.CustomProvidersRepository
import app.braid.mobile.domain.providers.ProvidersSessionExpiredException
import retrofit2.HttpException
import javax.inject.Inject

class DefaultCustomProvidersRepository
    @Inject
    constructor(
        private val api: CustomProvidersApi,
    ) : CustomProvidersRepository {
        /** Um 401 que a renovação não resolveu vira [ProvidersSessionExpiredException], como na lista do catálogo. */
        override suspend fun list(): CustomProvidersOverview =
            try {
                api.list().toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_UNAUTHORIZED) throw ProvidersSessionExpiredException(failure)
                throw failure
            }

        override suspend fun create(
            input: CustomProviderInput,
            address: String,
        ): CustomProvider = explained { api.create(input.toBody(address)).toDomain() }

        override suspend fun update(
            id: String,
            input: CustomProviderInput,
        ): CustomProvider = explained { api.update(id, input.toBody()).toDomain() }

        override suspend fun remove(id: String) = api.remove(id)

        private suspend fun <T> explained(call: suspend () -> T): T =
            try {
                call()
            } catch (failure: HttpException) {
                throw CustomProviderRefusedException(refusalCode(failure), failure)
            }
    }
