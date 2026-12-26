package app.braid.mobile.data.externalwrite

import app.braid.mobile.domain.externalwrite.AlwaysAllow
import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteField
import app.braid.mobile.domain.externalwrite.ExternalWriteStatus
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** As rotas são só da sessão (ADR 0095). Na leitura vai exatamente um dos três filtros. */
interface ExternalWritesApi {
    @GET("api/external-writes")
    suspend fun list(
        @Query("runId") runId: String? = null,
        @Query("threadId") threadId: String? = null,
        @Query("pending") pending: Boolean? = null,
    ): ExternalWriteListDto

    @POST("api/external-writes/{requestId}/approval")
    suspend fun approve(
        @Path("requestId") requestId: String,
    ): ExternalWriteDto

    @POST("api/external-writes/{requestId}/rejection")
    suspend fun reject(
        @Path("requestId") requestId: String,
    ): ExternalWriteDto

    /** "Sempre permitir neste repositório": `{}` ou, com o aviso lido, `{"confirmed": true}`. */
    @POST("api/external-writes/{requestId}/permission")
    suspend fun allow(
        @Path("requestId") requestId: String,
        @Body body: JsonObject,
    ): ExternalWriteDto
}

/** `externalWriteRequestSchema`. */
@Serializable
data class ExternalWriteDto(
    val id: String,
    val runId: String,
    val threadId: String,
    val service: String,
    val status: String,
    val readOutside: Boolean,
    val createdAt: String,
    val action: String,
    val fields: List<ExternalWriteFieldDto>,
    val detail: String? = null,
    val alwaysAllow: AlwaysAllowDto? = null,
)

@Serializable
data class ExternalWriteFieldDto(
    val label: String,
    val value: String,
)

@Serializable
data class AlwaysAllowDto(
    val action: String,
    val target: String,
)

@Serializable
data class ExternalWriteListDto(
    val requests: List<ExternalWriteDto>,
)

fun ExternalWriteDto.toDomain() =
    ExternalWrite(
        id = id,
        runId = runId,
        threadId = threadId,
        service = service,
        status = ExternalWriteStatus.fromCode(status),
        readOutside = readOutside,
        action = action,
        fields = fields.map { ExternalWriteField(it.label, it.value) },
        detail = detail?.takeIf { it.isNotEmpty() },
        alwaysAllow = alwaysAllow?.let { AlwaysAllow(it.action, it.target) },
    )
