package app.braid.mobile.data.externalrepositories

import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.WritePermission
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PUT
import retrofit2.http.Path
import java.time.Instant

/** `/api/ai/repositories` e `/api/ai/permissions`, as mesmas rotas que o web usa (ADR 0095). Só a sessão entra. */
interface ExternalRepositoriesApi {
    @GET("api/ai/repositories")
    suspend fun repositories(): ChosenRepositoriesDto

    @GET("api/ai/permissions")
    suspend fun permissions(): WritePermissionsDto

    /** O corpo é `{}` ou `{ confirmed: true }`. O público sem confirmação é 409 e nada é gravado. */
    @PUT("api/ai/repositories/{owner}/{repo}")
    suspend fun choose(
        @Path("owner") owner: String,
        @Path("repo") name: String,
        @Body body: JsonObject,
    ): ChosenRepositoryDto

    /** Responde 204. */
    @DELETE("api/ai/repositories/{owner}/{repo}")
    suspend fun remove(
        @Path("owner") owner: String,
        @Path("repo") name: String,
    )

    /** Responde 204. */
    @DELETE("api/ai/permissions/{service}/{operation}/{owner}/{repo}")
    suspend fun revoke(
        @Path("service") service: String,
        @Path("operation") operation: String,
        @Path("owner") owner: String,
        @Path("repo") name: String,
    )
}

/** `chosenRepositorySchema` do `packages/contracts`. */
@Serializable
data class ChosenRepositoryDto(
    val repository: String,
    @SerialName("public") val isPublic: Boolean? = null,
    val createdAt: String,
)

@Serializable
data class ChosenRepositoriesDto(
    val repositories: List<ChosenRepositoryDto>,
)

/** `externalWritePermissionSchema`. */
@Serializable
data class WritePermissionDto(
    val service: String,
    val operation: String,
    val target: String,
    val action: String,
    @SerialName("public") val isPublic: Boolean? = null,
    val createdAt: String,
    val freeLine: Boolean,
)

@Serializable
data class WritePermissionsDto(
    val permissions: List<WritePermissionDto>,
)

internal fun ChosenRepositoryDto.toDomain() = ChosenRepository(repository, isPublic, Instant.parse(createdAt))

internal fun WritePermissionDto.toDomain() =
    WritePermission(service, operation, target, action, isPublic, Instant.parse(createdAt), freeLine)
