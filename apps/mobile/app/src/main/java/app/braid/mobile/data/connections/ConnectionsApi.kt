package app.braid.mobile.data.connections

import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.ConnectionsOverview
import app.braid.mobile.domain.connections.Toolkit
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** `/api/ai/connections`, as mesmas rotas que o web usa. */
interface ConnectionsApi {
    @GET("api/ai/connections")
    suspend fun list(): ConnectionsDto

    /** O catálogo; sem o Composio configurado a API responde 404. */
    @GET("api/ai/connections/toolkits")
    suspend fun toolkits(
        @Query("query") query: String,
    ): List<ToolkitDto>

    /** O corpo é `{ toolkit }`: o app não manda `callbackUrl` (opcional no contrato). */
    @POST("api/ai/connections")
    suspend fun start(
        @Body body: JsonObject,
    ): StartConnectionDto

    /** Responde 204. */
    @DELETE("api/ai/connections/{id}")
    suspend fun disconnect(
        @Path("id") id: String,
    )
}

/** `composioToolkitSchema` do `packages/contracts`. */
@Serializable
data class ToolkitDto(
    val slug: String,
    val name: String,
    val logo: String? = null,
    val description: String? = null,
)

/** `composioConnectionSchema`; `status` é um de `ACTIVE`, `EXPIRED`, `FAILED` e `INACTIVE`. */
@Serializable
data class ConnectionDto(
    val id: String,
    val toolkit: ToolkitDto,
    val status: String,
    val alias: String? = null,
    val createdAt: String? = null,
)

/** `composioConnectionsSchema`. */
@Serializable
data class ConnectionsDto(
    val configured: Boolean,
    val connections: List<ConnectionDto> = emptyList(),
)

/** `startComposioConnectionResultSchema`. */
@Serializable
data class StartConnectionDto(
    val redirectUrl: String,
)

internal fun ToolkitDto.toDomain() = Toolkit(slug = slug, name = name, logo = logo, description = description)

/** Uma situação que o app não conhece pede reconectar, como as de erro. */
internal fun String.toConnectionStatus(): ConnectionStatus =
    when (this) {
        "ACTIVE" -> ConnectionStatus.Active
        "EXPIRED" -> ConnectionStatus.Expired
        "FAILED" -> ConnectionStatus.Failed
        else -> ConnectionStatus.Inactive
    }

internal fun ConnectionDto.toDomain() =
    Connection(id = id, toolkit = toolkit.toDomain(), status = status.toConnectionStatus(), alias = alias)

internal fun ConnectionsDto.toDomain() =
    ConnectionsOverview(configured = configured, connections = connections.map(ConnectionDto::toDomain))
