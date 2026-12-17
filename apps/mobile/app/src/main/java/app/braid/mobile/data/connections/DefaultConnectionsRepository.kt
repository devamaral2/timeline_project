package app.braid.mobile.data.connections

import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_TOO_MANY_REQUESTS
import app.braid.mobile.domain.connections.ConnectionsOverview
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.GuideRefreshLimitException
import app.braid.mobile.domain.connections.GuideState
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.ToolkitDetail
import app.braid.mobile.domain.connections.ToolkitNotFoundException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.HttpException
import javax.inject.Inject

class DefaultConnectionsRepository
    @Inject
    constructor(
        private val api: ConnectionsApi,
    ) : ConnectionsRepository {
        override suspend fun list(): ConnectionsOverview = api.list().toDomain()

        override suspend fun searchToolkits(query: String): List<Toolkit> = api.toolkits(query).map(ToolkitDto::toDomain)

        override suspend fun detail(slug: String): ToolkitDetail =
            try {
                api.detail(slug).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) {
                    throw ToolkitNotFoundException(failure)
                }
                throw failure
            }

        override suspend fun refreshGuide(slug: String): GuideState =
            try {
                api.refreshGuide(slug).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) {
                    throw ToolkitNotFoundException(failure)
                }
                if (failure.code() == HTTP_TOO_MANY_REQUESTS) throw GuideRefreshLimitException(failure)
                throw failure
            }

        override suspend fun start(toolkit: String): String = api.start(buildJsonObject { put("toolkit", toolkit) }).redirectUrl

        override suspend fun disconnect(id: String) = api.disconnect(id)
    }
