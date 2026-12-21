package app.braid.mobile.data.accesskey

import app.braid.mobile.domain.accesskey.AccessKey
import app.braid.mobile.domain.accesskey.CreatedAccessKey
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import java.time.Instant

/** `/auth/access-keys`, no Auth: as rotas que o proxy do web (`/api/session/access-keys`) chama com a sessão da pessoa. */
interface AccessKeyApi {
    @GET("auth/access-keys")
    suspend fun list(): AccessKeyListDto

    /** O corpo é `{ name, expiresAt? }`, sem campo a mais (o Auth recusa). Responde 201 com a chave, uma única vez. */
    @POST("auth/access-keys")
    suspend fun create(
        @Body body: JsonObject,
    ): CreatedAccessKeyDto

    /** Responde 204. */
    @DELETE("auth/access-keys/{id}")
    suspend fun revoke(
        @Path("id") id: String,
    )
}

/** `AccessKeySummary` do `packages/contracts`. */
@Serializable
data class AccessKeyDto(
    val id: String,
    val name: String,
    val lastFour: String,
    val createdAt: String,
    val expiresAt: String? = null,
    val lastUsedAt: String? = null,
)

@Serializable
data class AccessKeyListDto(
    val keys: List<AccessKeyDto>,
)

/** `CreatedAccessKey`: o resumo e a chave inteira no mesmo objeto. */
@Serializable
data class CreatedAccessKeyDto(
    val id: String,
    val name: String,
    val lastFour: String,
    val createdAt: String,
    val expiresAt: String? = null,
    val lastUsedAt: String? = null,
    val key: String,
) {
    override fun toString(): String = "CreatedAccessKeyDto($id, chave oculta)"
}

internal fun AccessKeyDto.toDomain() =
    AccessKey(
        id = id,
        name = name,
        lastFour = lastFour,
        createdAt = Instant.parse(createdAt),
        expiresAt = expiresAt?.let(Instant::parse),
        lastUsedAt = lastUsedAt?.let(Instant::parse),
    )

internal fun CreatedAccessKeyDto.toDomain() =
    CreatedAccessKey(
        summary = AccessKeyDto(id, name, lastFour, createdAt, expiresAt, lastUsedAt).toDomain(),
        key = key,
    )
