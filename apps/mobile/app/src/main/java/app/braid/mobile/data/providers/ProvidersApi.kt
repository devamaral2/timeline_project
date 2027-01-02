package app.braid.mobile.data.providers

import app.braid.mobile.data.requests.FreeUsageDto
import app.braid.mobile.data.vault.VaultKeyDto
import app.braid.mobile.data.vault.toDomain
import app.braid.mobile.domain.providers.CustomApi
import app.braid.mobile.domain.providers.CustomApiFormat
import app.braid.mobile.domain.providers.CustomApiInput
import app.braid.mobile.domain.providers.CustomModel
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.DefaultModelStatus
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProviderModel
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.SavedCustomApi
import app.braid.mobile.domain.request.ModelEffort
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/** `/api/ai/providers`, `/api/ai/custom-providers`, `/api/ai/default-model` e `/api/ai/router-model`, as mesmas rotas que o web usa. */
interface ProvidersApi {
    @GET("api/ai/providers")
    suspend fun providers(): ProvidersDto

    @GET("api/ai/default-model")
    suspend fun defaultModel(): DefaultModelDto

    @PUT("api/ai/default-model")
    suspend fun setDefaultModel(
        @Body body: DefaultChoiceDto,
    ): DefaultModelDto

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

    /** Uma API personalizada (ADR 0098). */
    @POST("api/ai/custom-providers")
    suspend fun createCustomProvider(
        @Body body: CustomProviderInputDto,
    ): CustomProviderDto

    /** Troca tudo menos o endereço. */
    @PUT("api/ai/custom-providers/{id}")
    suspend fun updateCustomProvider(
        @Path("id") id: String,
        @Body body: CustomProviderInputDto,
    ): CustomProviderDto

    @DELETE("api/ai/custom-providers/{id}")
    suspend fun removeCustomProvider(
        @Path("id") id: String,
    )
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
    val custom: CustomConfigDto? = null,
)

/** `customProviderConfigSchema`: o cadastro de uma API personalizada na lista de provedores. */
@Serializable
data class CustomConfigDto(
    val baseUrl: String,
    val api: String,
    val authHeader: Boolean,
    val models: List<CustomModelDto>,
)

/** [name] nulo só no envio: a API usa o id. */
@Serializable
data class CustomModelDto(
    val id: String,
    val name: String? = null,
    val reasoning: Boolean,
    val images: Boolean,
    val contextWindow: Int,
    val maxTokens: Int,
)

/** `customProviderSchema`: o que o `POST` e o `PUT` devolvem. */
@Serializable
data class CustomProviderDto(
    val id: String,
    val name: String,
    val baseUrl: String,
    val api: String,
    val authHeader: Boolean,
    val models: List<CustomModelDto>,
)

/** `createCustomProviderInputSchema` e, sem [baseUrl], `updateCustomProviderInputSchema`: o endereço não muda. */
@Serializable
data class CustomProviderInputDto(
    val name: String,
    val baseUrl: String? = null,
    val api: String,
    val authHeader: Boolean,
    val models: List<CustomModelDto>,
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
    /** Ausente no fio quando desligado. */
    val noDataCollection: Boolean? = null,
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
        custom = custom?.toDomain(),
    )

/** Um formato que este app não conhece deixa a linha sem o cadastro: editá-la aqui gravaria outro no lugar. */
internal fun CustomConfigDto.toDomain(): CustomApi? =
    CustomApiFormat.entries.firstOrNull { it.code == api }?.let { CustomApi(baseUrl, it, authHeader, models.map(CustomModelDto::toDomain)) }

internal fun CustomModelDto.toDomain() = CustomModel(id, name, reasoning, images, contextWindow, maxTokens)

/** Salva por este app, a API volta num formato que ele conhece. */
internal fun CustomProviderDto.toDomain() =
    SavedCustomApi(id, name, checkNotNull(CustomConfigDto(baseUrl, api, authHeader, models).toDomain()) { "Formato desconhecido: $api" })

internal fun CustomApiInput.toDto(baseUrl: String? = null) =
    CustomProviderInputDto(
        name = name,
        baseUrl = baseUrl,
        api = format.code,
        authHeader = authHeader,
        models = models.map { CustomModelDto(it.id, it.name, it.reasoning, it.images, it.contextWindow, it.maxTokens) },
    )

/** Um esforço desconhecido vira "Médio", o padrão da tela; um status desconhecido, o estado sem escolha. */
internal fun DefaultModelDto.toDomain() =
    DefaultModel(
        choice =
            default?.let {
                val effort = ModelEffort.fromCodeOrNull(it.effort) ?: ModelEffort.Medium
                DefaultChoice(it.provider, it.model, effort, it.noDataCollection == true)
            },
        status = DefaultModelStatus.entries.firstOrNull { it.code == status } ?: DefaultModelStatus.Unset,
    )

internal fun DefaultChoice.toDto() = DefaultChoiceDto(provider, model, effort.code, noDataCollection.takeIf { it })
