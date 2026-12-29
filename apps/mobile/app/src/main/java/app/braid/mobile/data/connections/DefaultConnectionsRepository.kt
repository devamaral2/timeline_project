package app.braid.mobile.data.connections

import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_TOO_MANY_REQUESTS
import app.braid.mobile.data.http.openRunLimitText
import app.braid.mobile.data.http.refusedInput
import app.braid.mobile.domain.connections.ConnectionKeyMissingException
import app.braid.mobile.domain.connections.ConnectionStart
import app.braid.mobile.domain.connections.ConnectionsOverview
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.GuideRefreshLimitException
import app.braid.mobile.domain.connections.GuideRefreshRefusedException
import app.braid.mobile.domain.connections.GuideState
import app.braid.mobile.domain.connections.ServiceKeyRejectedException
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.ToolkitDetail
import app.braid.mobile.domain.connections.ToolkitNotFoundException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import retrofit2.HttpException
import javax.inject.Inject

class DefaultConnectionsRepository
    @Inject
    constructor(
        private val api: ConnectionsApi,
    ) : ConnectionsRepository {
        override suspend fun list(): ConnectionsOverview = api.list().toDomain()

        override suspend fun searchToolkits(query: String): List<Toolkit> = withPersonKey { api.toolkits(query).map(ToolkitDto::toDomain) }

        override suspend fun detail(slug: String): ToolkitDetail =
            try {
                withPersonKey { api.detail(slug).toDomain() }
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) {
                    throw ToolkitNotFoundException(failure)
                }
                throw failure
            }

        override suspend fun refreshGuide(slug: String): GuideState =
            try {
                withPersonKey { api.refreshGuide(slug).toDomain() }
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) {
                    throw ToolkitNotFoundException(failure)
                }
                if (failure.code() == HTTP_TOO_MANY_REQUESTS) {
                    // Os pedidos demais em andamento também são 429: o corpo separa os dois.
                    openRunLimitText(failure)?.let { throw GuideRefreshRefusedException(it, failure) }
                    throw GuideRefreshLimitException(failure)
                }
                throw failure
            }

        override suspend fun start(toolkit: String): ConnectionStart =
            withPersonKey {
                val next = api.start(buildJsonObject { put("toolkit", toolkit) }).toDomain()
                checkNotNull(next) { "Resposta sem próximo passo." }
            }

        override suspend fun connectWithKey(
            toolkit: String,
            credentials: Map<String, String>,
        ) {
            val body =
                buildJsonObject {
                    put("toolkit", toolkit)
                    putJsonObject("credentials") { credentials.forEach { (name, value) -> put(name, value) } }
                }
            try {
                withPersonKey { api.start(body) }
            } catch (failure: HttpException) {
                if (refusedInput(failure.code())) throw ServiceKeyRejectedException(failure)
                throw failure
            }
        }

        override suspend fun disconnect(id: String) = withPersonKey { api.disconnect(id) }

        /** Nas rotas de Conexões, 409 é a falta da chave da pessoa. */
        private suspend fun <T> withPersonKey(call: suspend () -> T): T =
            try {
                call()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_CONFLICT) throw ConnectionKeyMissingException(failure)
                throw failure
            }
    }
