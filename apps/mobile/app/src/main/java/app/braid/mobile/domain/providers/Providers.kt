package app.braid.mobile.domain.providers

import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.vault.VaultKey

/** De quanto em quanto tempo a tela pergunta pela conferência: o `PROVIDERS_POLL_INTERVAL_MS` de `lib/providers/labels.ts`. */
const val PROVIDERS_POLL_MS = 1_000L

/** O que o provedor oferece. [efforts] vazio: o modelo não tem o que escolher. */
data class ProviderModel(
    val id: String,
    val name: String,
    val efforts: List<ModelEffort>,
)

/** Um provedor do catálogo; [id] é também o nome da chave dele no vault. */
data class Provider(
    val id: String,
    val name: String,
    val defaultModel: String,
    val models: List<ProviderModel>,
    /** A pessoa tem uma chave deste provedor aceita e em vigor. */
    val connected: Boolean,
    val current: VaultKey? = null,
    val candidate: VaultKey? = null,
) {
    val hasKey: Boolean get() = current != null || candidate != null
}

/** [published] falso: o worker ainda não publicou o catálogo. [ready] falso: o servidor não tem o par do vault. */
data class ProvidersCatalog(
    val published: Boolean,
    val ready: Boolean,
    val providers: List<Provider>,
)

/** O modelo padrão da pessoa (`ModelSelection` do contrato, com o provedor como texto livre). */
data class DefaultChoice(
    val provider: String,
    val model: String,
    val effort: ModelEffort,
)

enum class DefaultModelStatus(
    val code: String,
) {
    Unset("unset"),
    Ready("ready"),
    MissingKey("missing_key"),
    Retired("retired"),
}

data class DefaultModel(
    val choice: DefaultChoice?,
    val status: DefaultModelStatus,
)

/** O modelo do roteador (`RouterModelSelection` do contrato). */
data class RouterChoice(
    val provider: String,
    val model: String,
)

enum class RouterModelStatus(
    val code: String,
) {
    App("app"),
    Ready("ready"),
    MissingKey("missing_key"),
    Refused("refused"),
    Retired("retired"),
}

data class RouterModel(
    val choice: RouterChoice?,
    val status: RouterModelStatus,
    /** Os provedores que podem atender o roteador. */
    val providers: List<String>,
)

/** As leituras e as gravações da tela. Ligar e desligar um provedor é pelo `VaultRepository`, com o id no lugar do nome. */
interface ProvidersRepository {
    suspend fun catalog(): ProvidersCatalog

    suspend fun defaultModel(): DefaultModel

    suspend fun setDefaultModel(choice: DefaultChoice): DefaultModel

    suspend fun routerModel(): RouterModel

    suspend fun setRouterModel(choice: RouterChoice): RouterModel

    /** `DELETE`: volta ao modelo do app. */
    suspend fun clearRouterModel(): RouterModel

    /**
     * O uso grátis da pessoa (spec #436). É um extra da tela: qualquer falha (rede, servidor, sessão) vale `null`, e a tela
     * segue sem a seção.
     */
    suspend fun freeUsage(): FreeUsage?
}

/** A API recusou a escolha; [code] é o `code` do corpo (`model_key_missing`, `model_retired`…), quando veio. */
class ProviderChoiceRefusedException(
    val code: String?,
    cause: Throwable,
) : Exception(cause)

class ProvidersSessionExpiredException(
    cause: Throwable,
) : Exception(cause)
