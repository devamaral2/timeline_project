package app.braid.mobile.domain.providers

import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.vault.VaultKey

/** De quanto em quanto tempo a página pergunta pela conferência de uma chave: o `POLL_MS` do `models-screen.tsx`. */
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
    /** O cadastro, quando é uma API personalizada (ADR 0098). */
    val custom: CustomApi? = null,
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
    /** Só um provedor que não coleta os dados da pessoa atende ([ModelSelection.noDataCollection]). */
    val noDataCollection: Boolean = false,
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

/** As leituras e as gravações da tela. Ligar e desligar um provedor é pelo `VaultRepository`, com o id no lugar do nome. */
interface ProvidersRepository {
    suspend fun catalog(): ProvidersCatalog

    suspend fun defaultModel(): DefaultModel

    suspend fun setDefaultModel(choice: DefaultChoice): DefaultModel

    /**
     * O uso grátis da pessoa (spec #436). É um extra da página: qualquer falha (rede, servidor, sessão) vale `null`, e ela
     * segue sem o saldo.
     */
    suspend fun freeUsage(): FreeUsage?

    /**
     * O cadastro de uma API personalizada (ADR 0098). A chave não vai aqui: ela se salva no vault, com o id devolvido. Uma recusa
     * com motivo vira [CustomApiRefusedException].
     */
    suspend fun createCustomApi(
        input: CustomApiInput,
        baseUrl: String,
    ): SavedCustomApi

    /** Troca tudo menos o endereço. */
    suspend fun updateCustomApi(
        id: String,
        input: CustomApiInput,
    ): SavedCustomApi

    /** Remove o cadastro e a chave dele. */
    suspend fun removeCustomApi(id: String)
}

class ProvidersSessionExpiredException(
    cause: Throwable,
) : Exception(cause)
