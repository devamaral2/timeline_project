package app.braid.mobile.data.connections

import app.braid.mobile.domain.connections.ConnectionsOverview
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.Toolkit
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject

class DefaultConnectionsRepository
    @Inject
    constructor(
        private val api: ConnectionsApi,
    ) : ConnectionsRepository {
        override suspend fun list(): ConnectionsOverview = api.list().toDomain()

        override suspend fun searchToolkits(query: String): List<Toolkit> = api.toolkits(query).map(ToolkitDto::toDomain)

        override suspend fun start(toolkit: String): String = api.start(buildJsonObject { put("toolkit", toolkit) }).redirectUrl

        override suspend fun disconnect(id: String) = api.disconnect(id)
    }
