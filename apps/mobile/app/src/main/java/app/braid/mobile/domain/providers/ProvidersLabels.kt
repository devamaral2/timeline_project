package app.braid.mobile.domain.providers

import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultStatusTone
import app.braid.mobile.domain.vault.announcement
import app.braid.mobile.domain.vault.vaultStatusLabel
import app.braid.mobile.domain.vault.vaultStatusTone
import java.text.Normalizer

// Port do `lib/providers/labels.ts` do web: busca, modelos usáveis, selos, textos de estado e situação das chaves.

/** Um modelo que a pessoa pode usar agora: o provedor dele está ligado (e, no roteador, na lista permitida). */
data class UsableModel(
    val provider: String,
    val providerName: String,
    val model: String,
    val modelName: String,
    val efforts: List<ModelEffort>,
) {
    val key: String get() = providerModelKey(provider, model)
}

/** O mesmo texto que o `<select>` do web usa como valor da opção. */
fun providerModelKey(
    provider: String,
    model: String,
): String = "$provider::$model"

private val DIACRITICS = Regex("\\p{Mn}+")

/** Sem acento e sem caixa: "openai" acha "OpenAI" e "gemini" acha um modelo do OpenRouter. */
private fun normalize(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD).replace(DIACRITICS, "").lowercase()

private val SPACES = Regex("\\s+")

/** A busca da tela: toda palavra precisa estar no nome ou no id do provedor, ou no nome ou id de um modelo dele. */
fun filterProviders(
    providers: List<Provider>,
    query: String,
): List<Provider> {
    val words = normalize(query).split(SPACES).filter { it.isNotEmpty() }
    if (words.isEmpty()) return providers
    return providers.filter { provider ->
        val haystack = normalize("${provider.name} ${provider.id} ${provider.models.joinToString(" ") { "${it.name} ${it.id}" }}")
        words.all { haystack.contains(it) }
    }
}

/**
 * Os modelos que a pessoa pode usar agora: só os provedores que ela ligou ([Provider.connected]). Para o roteador,
 * [allowedProviders] restringe ainda mais (só o OpenRouter, por privacidade).
 */
fun usableModels(
    providers: List<Provider>,
    allowedProviders: List<String>? = null,
): List<UsableModel> =
    providers
        .filter { it.connected && (allowedProviders == null || it.id in allowedProviders) }
        .flatMap { provider ->
            provider.models.map { UsableModel(provider.id, provider.name, it.id, it.name, it.efforts) }
        }

/** Os nomes para mostrar uma escolha, mesmo quando o provedor ou o modelo saiu do catálogo. */
fun modelDisplayNames(
    providers: List<Provider>,
    provider: String,
    model: String,
): Pair<String, String> {
    val found = providers.firstOrNull { it.id == provider }
    return (found?.name ?: provider) to (found?.models?.firstOrNull { it.id == model }?.name ?: model)
}

/** O esforço que a tela marca: o que vinha na escolha, se o modelo o tem; senão "Médio", se o modelo o tem; senão o primeiro. */
fun preferredEffort(
    efforts: List<ModelEffort>,
    wanted: ModelEffort? = null,
): ModelEffort =
    when {
        wanted != null && wanted in efforts -> wanted
        ModelEffort.Medium in efforts -> ModelEffort.Medium
        else -> efforts.firstOrNull() ?: ModelEffort.Medium
    }

/** Ainda pode mudar sozinha: alguma chave do provedor está "conferindo" e o worker ainda não desistiu. */
fun providerPending(provider: Provider): Boolean =
    listOfNotNull(provider.current, provider.candidate).any { it.status == VaultKeyStatus.Checking && !it.checkFailed }

fun providerKeyStatusLabel(key: VaultKey): String = vaultStatusLabel(key)

fun providerKeyStatusTone(key: VaultKey): VaultStatusTone = vaultStatusTone(key.status, key.checkFailed)

/** As mudanças de situação entre duas leituras, com o nome do provedor, para o leitor de tela anunciar. */
fun providerStatusAnnouncements(
    previous: List<Provider>,
    next: List<Provider>,
): List<String> {
    val before = previous.associateBy { it.id }
    return next.mapNotNull { provider ->
        before[provider.id]?.let {
            announcement(
                VaultEntry(it.id, it.current, it.candidate),
                VaultEntry(provider.id, provider.current, provider.candidate),
                provider.name,
            )
        }
    }
}

private const val ASCII_FIRST = '\u0021'
private const val ASCII_LAST = '\u007e'

/** O que o `String.trim()` do JS tira das pontas: espaços, quebras de linha e o BOM. */
private fun String.trimLikeJs(): String = trim { it.isWhitespace() || Character.isSpaceChar(it) || it == '\uFEFF' }

/** A chave sem as sobras das pontas, o que vai para a rede. */
fun providerKeyValue(raw: String): String = raw.trimLikeJs()

/**
 * A chave digitada segue as regras do Vault e do contrato: ASCII visível, de 8 a 4096 caracteres, sem espaços nas
 * pontas. Devolve o aviso da tela, ou `null` quando a chave pode ir.
 */
fun providerKeyProblem(
    raw: String,
    providerName: String,
): String? {
    val value = providerKeyValue(raw)
    return when {
        value.isEmpty() -> ProvidersTexts.keyRequired(providerName)
        value.length < VAULT_KEY_MIN_LENGTH ||
            value.length > VAULT_KEY_MAX_LENGTH ||
            value.any { it < ASCII_FIRST || it > ASCII_LAST } -> ProvidersTexts.INVALID_KEY
        else -> null
    }
}

/** O selo do modelo padrão; `MissingKey` e `Retired` são avisos. */
fun defaultModelBadge(status: DefaultModelStatus): String =
    when (status) {
        DefaultModelStatus.Ready -> ProvidersTexts.DEFAULT_BADGE_READY
        DefaultModelStatus.MissingKey -> ProvidersTexts.DEFAULT_BADGE_MISSING_KEY
        DefaultModelStatus.Retired -> ProvidersTexts.DEFAULT_BADGE_RETIRED
        DefaultModelStatus.Unset -> ProvidersTexts.DEFAULT_BADGE_UNSET
    }

enum class StatusTone { Ok, Warning, Neutral }

fun defaultModelStatusTone(status: DefaultModelStatus): StatusTone =
    when (status) {
        DefaultModelStatus.Ready -> StatusTone.Ok
        DefaultModelStatus.MissingKey, DefaultModelStatus.Retired -> StatusTone.Warning
        DefaultModelStatus.Unset -> StatusTone.Neutral
    }

/** O selo do roteador; `MissingKey`, `Refused` e `Retired` são avisos. */
fun routerModelBadge(status: RouterModelStatus): String =
    when (status) {
        RouterModelStatus.Ready -> ProvidersTexts.ROUTER_BADGE_READY
        RouterModelStatus.MissingKey -> ProvidersTexts.ROUTER_BADGE_MISSING_KEY
        RouterModelStatus.Refused -> ProvidersTexts.ROUTER_BADGE_REFUSED
        RouterModelStatus.Retired -> ProvidersTexts.ROUTER_BADGE_RETIRED
        RouterModelStatus.App -> ProvidersTexts.ROUTER_BADGE_APP
    }

fun routerModelStatusTone(status: RouterModelStatus): StatusTone =
    when (status) {
        RouterModelStatus.Ready -> StatusTone.Ok
        RouterModelStatus.MissingKey, RouterModelStatus.Refused, RouterModelStatus.Retired -> StatusTone.Warning
        RouterModelStatus.App -> StatusTone.Neutral
    }

/** O que a seção do modelo padrão diz sobre o estado agora; o esforço só aparece quando o modelo o tem. */
fun defaultStatusText(
    model: DefaultModel,
    providers: List<Provider>,
): String {
    val choice = model.choice
    if (choice == null || model.status == DefaultModelStatus.Unset) return ProvidersTexts.DEFAULT_UNSET
    val (providerName, modelName) = modelDisplayNames(providers, choice.provider, choice.model)
    return when (model.status) {
        DefaultModelStatus.Ready -> {
            val found =
                providers.firstOrNull { it.id == choice.provider }?.models?.firstOrNull { it.id == choice.model }
            val effort = if (found != null && found.efforts.isNotEmpty()) choice.effort.label else null
            ProvidersTexts.defaultReady(modelName, providerName, effort)
        }
        DefaultModelStatus.MissingKey -> ProvidersTexts.defaultMissingKey(modelName, providerName)
        else -> ProvidersTexts.defaultRetired(modelName, providerName)
    }
}

/** O que a seção do roteador diz sobre o estado agora. */
fun routerStatusText(
    router: RouterModel,
    providers: List<Provider>,
): String {
    val choice = router.choice
    if (router.status == RouterModelStatus.App || choice == null) return ProvidersTexts.ROUTER_APP
    val (providerName, modelName) = modelDisplayNames(providers, choice.provider, choice.model)
    return when (router.status) {
        RouterModelStatus.Ready -> ProvidersTexts.routerReady(modelName, providerName)
        RouterModelStatus.MissingKey -> ProvidersTexts.routerMissingKey(providerName)
        RouterModelStatus.Refused -> ProvidersTexts.routerRefused(providerName)
        else -> ProvidersTexts.routerRetired(modelName, providerName)
    }
}

/** O que a tela diz quando `PUT /api/ai/default-model` recusa, pelo `code` que a API mandou. */
fun defaultSaveProblemText(code: String?): String =
    when (code) {
        "model_key_missing" -> ProvidersTexts.DEFAULT_SAVE_KEY_MISSING
        "model_key_refused" -> ProvidersTexts.DEFAULT_SAVE_KEY_REFUSED
        "model_retired" -> ProvidersTexts.DEFAULT_SAVE_MODEL_RETIRED
        "invalid_input" -> ProvidersTexts.DEFAULT_SAVE_INVALID_EFFORT
        else -> ProvidersTexts.DEFAULT_SAVE_FAILURE
    }

/** O que a tela diz quando `PUT /api/ai/router-model` recusa, pelo `code` que a API mandou. */
fun routerSaveProblemText(code: String?): String =
    when (code) {
        "model_key_missing" -> ProvidersTexts.ROUTER_SAVE_KEY_MISSING
        "model_key_refused" -> ProvidersTexts.ROUTER_SAVE_KEY_REFUSED
        "model_retired" -> ProvidersTexts.ROUTER_SAVE_MODEL_RETIRED
        "model_privacy_unsupported" -> ProvidersTexts.ROUTER_SAVE_PRIVACY_UNSUPPORTED
        else -> ProvidersTexts.ROUTER_SAVE_FAILURE
    }
