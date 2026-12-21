package app.braid.mobile.data.providers

import app.braid.mobile.data.requests.FreeUsageDto
import app.braid.mobile.data.vault.VaultKeyDto
import app.braid.mobile.data.vault.toDomain
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.DefaultModelStatus
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProviderModel
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.RouterChoice
import app.braid.mobile.domain.providers.RouterModel
import app.braid.mobile.domain.providers.RouterModelStatus
import app.braid.mobile.domain.request.ModelEffort
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PUT

/** `/api/ai/providers`, `/api/ai/default-model` e `/api/ai/router-model`, as mesmas rotas que o web usa. */
interface ProvidersApi {
    @GET("api/ai/providers")
    suspend fun providers(): ProvidersDto

    @GET("api/ai/default-model")
    suspend fun defaultModel(): DefaultModelDto

    @PUT("api/ai/default-model")
    suspend fun setDefaultModel(
        @Body body: DefaultChoiceDto,
    ): DefaultModelDto

    @GET("api/ai/router-model")
    suspend fun routerModel(): RouterModelDto

    @PUT("api/ai/router-model")
    suspend fun setRouterModel(
        @Body body: RouterChoiceDto,
    ): RouterModelDto

    /** Volta ao modelo do app. */
    @DELETE("api/ai/router-model")
    suspend fun clearRouterModel(): RouterModelDto

    /** Quanto do total de pedidos grátis a pessoa já usou; o administrador não tem limite (spec #436). */
    @GET("api/ai/free-usage")
    suspend fun freeUsage(): FreeUsageDto
}

/** `providersSchema` do `packages/contracts`. */
@Serializable
data class ProvidersDto(
    val published: Boolean,
    val ready: Boolean,
    val providers: List<ProviderDto>,
)

@Serializable
data class ProviderDto(
    val id: String,
    val name: String,
    val defaultModel: String,
    val models: List<ProviderModelDto>,
    val connected: Boolean,
    val current: VaultKeyDto? = null,
    val candidate: VaultKeyDto? = null,
)

@Serializable
data class ProviderModelDto(
    val id: String,
    val name: String,
    val efforts: List<String>,
)

/** `modelSelectionSchema`: o corpo do `PUT /api/ai/default-model` e o `default` da resposta. */
@Serializable
data class DefaultChoiceDto(
    val provider: String,
    val model: String,
    val effort: String,
)

@Serializable
data class DefaultModelDto(
    val default: DefaultChoiceDto? = null,
    val status: String,
)

/** `routerModelSelectionSchema`: o corpo do `PUT /api/ai/router-model` e o `model` da resposta. */
@Serializable
data class RouterChoiceDto(
    val provider: String,
    val model: String,
)

@Serializable
data class RouterModelDto(
    val model: RouterChoiceDto? = null,
    val status: String,
    val providers: List<String>,
)

internal fun ProvidersDto.toDomain() = ProvidersCatalog(published, ready, providers.map(ProviderDto::toDomain))

internal fun ProviderDto.toDomain() =
    Provider(
        id = id,
        name = name,
        defaultModel = defaultModel,
        models = models.map { ProviderModel(it.id, it.name, it.efforts.mapNotNull(ModelEffort::fromCodeOrNull)) },
        connected = connected,
        current = current?.toDomain(),
        candidate = candidate?.toDomain(),
    )

/** Um esforço desconhecido vira "Médio", o padrão da tela; um status desconhecido, o estado sem escolha. */
internal fun DefaultModelDto.toDomain() =
    DefaultModel(
        choice = default?.let { DefaultChoice(it.provider, it.model, ModelEffort.fromCodeOrNull(it.effort) ?: ModelEffort.Medium) },
        status = DefaultModelStatus.entries.firstOrNull { it.code == status } ?: DefaultModelStatus.Unset,
    )

internal fun RouterModelDto.toDomain() =
    RouterModel(
        choice = model?.let { RouterChoice(it.provider, it.model) },
        status = RouterModelStatus.entries.firstOrNull { it.code == status } ?: RouterModelStatus.App,
        providers = providers,
    )

internal fun DefaultChoice.toDto() = DefaultChoiceDto(provider, model, effort.code)

internal fun RouterChoice.toDto() = RouterChoiceDto(provider, model)
