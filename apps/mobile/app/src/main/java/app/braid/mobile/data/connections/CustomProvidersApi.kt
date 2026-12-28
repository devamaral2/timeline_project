package app.braid.mobile.data.connections

import app.braid.mobile.data.vault.VaultKeyDto
import app.braid.mobile.data.vault.toDomain
import app.braid.mobile.domain.connections.CustomProvider
import app.braid.mobile.domain.connections.CustomProviderInput
import app.braid.mobile.domain.connections.CustomProviderModel
import app.braid.mobile.domain.connections.CustomProvidersOverview
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/** `/api/ai/custom-providers` (ADR 0098), as mesmas rotas que o web usa. A chave de cada um se salva pelo vault, com o id dele. */
interface CustomProvidersApi {
    @GET("api/ai/custom-providers")
    suspend fun list(): CustomProvidersDto

    @POST("api/ai/custom-providers")
    suspend fun create(
        @Body body: JsonObject,
    ): CustomProviderDto

    @PUT("api/ai/custom-providers/{id}")
    suspend fun update(
        @Path("id") id: String,
        @Body body: JsonObject,
    ): CustomProviderDto

    /** Responde 204. */
    @DELETE("api/ai/custom-providers/{id}")
    suspend fun remove(
        @Path("id") id: String,
    )
}

/** `customProvidersSchema` do `packages/contracts`. */
@Serializable
data class CustomProvidersDto(
    val ready: Boolean,
    val providers: List<CustomProviderDto>,
)

/** `customProviderSchema`. */
@Serializable
data class CustomProviderDto(
    val id: String,
    val name: String,
    val baseUrl: String,
    val models: List<CustomProviderModelDto>,
    val connected: Boolean,
    val current: VaultKeyDto? = null,
    val candidate: VaultKeyDto? = null,
)

@Serializable
data class CustomProviderModelDto(
    val id: String,
    val name: String,
)

internal fun CustomProvidersDto.toDomain() = CustomProvidersOverview(ready, providers.map(CustomProviderDto::toDomain))

internal fun CustomProviderDto.toDomain() =
    CustomProvider(
        id = id,
        name = name,
        baseUrl = baseUrl,
        models = models.map { CustomProviderModel(it.id, it.name) },
        connected = connected,
        current = current?.toDomain(),
        candidate = candidate?.toDomain(),
    )

/** O corpo do `PUT` e, com [address], o do `POST`. O nome vazio de um modelo não vai: vale o identificador. */
internal fun CustomProviderInput.toBody(address: String? = null): JsonObject =
    buildJsonObject {
        put("name", name)
        putJsonArray("models") {
            models.forEach { model ->
                addJsonObject {
                    put("id", model.id)
                    if (model.name.isNotEmpty()) put("name", model.name)
                }
            }
        }
        if (address != null) put("baseUrl", address)
    }
