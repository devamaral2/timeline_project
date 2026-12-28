package app.braid.mobile.domain.vault

import app.braid.mobile.domain.providers.COMPOSIO_SERVICE
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.request.isCustomProviderId
import java.text.Collator
import java.util.Locale

/** Port do `lib/vault/labels.ts` do web: nomes dos serviços, situação, espera e o que o leitor de tela anuncia. */

private val SERVICE_LABELS =
    mapOf(
        "openrouter" to "OpenRouter",
        "anthropic" to "Anthropic",
        "openai" to "OpenAI",
        "composio" to "Composio",
        "exa" to "Exa",
        "firecrawl" to "Firecrawl",
        "github" to "GitHub",
        "ai-memory" to "ai-memory",
    )

/** Um nome que o app não conhece aparece como veio, sem sumir da tela. */
fun vaultServiceLabel(name: String): String = SERVICE_LABELS[name] ?: name

/** A página onde se salva a chave de um serviço. */
fun vaultKeyPlace(name: String): String =
    if (name == COMPOSIO_SERVICE || isCustomProviderId(name)) VaultTexts.CONNECTIONS_PLACE else VaultTexts.PROVIDERS_PLACE

/** Uma chave salva, com o nome do serviço que a tela mostra. */
data class SavedKey(
    val entry: VaultEntry,
    val label: String,
) {
    val name: String get() = entry.name
    val current: VaultKey? get() = entry.current
    val candidate: VaultKey? get() = entry.candidate
}

/** O `localeCompare` do web, em pt-BR. */
private val NAME_ORDER: Collator = Collator.getInstance(Locale.forLanguageTag("pt-BR"))

/** Tudo o que a pessoa salvou: as chaves da lista do vault e as dos provedores (os do catálogo e os que ela acrescentou), sem repetir e em ordem de nome. */
fun savedKeys(
    entries: List<VaultEntry>,
    providers: List<Provider>,
): List<SavedKey> {
    val known = entries.map { it.name }.toSet()
    return (
        entries.map { SavedKey(it, vaultServiceLabel(it.name)) } +
            providers.filter { it.id !in known }.map { SavedKey(VaultEntry(it.id, it.current, it.candidate), it.name) }
    ).filter { it.entry.hasKey }
        .sortedWith { left, right -> NAME_ORDER.compare(left.label, right.label) }
}

fun vaultStatusLabel(key: VaultKey): String =
    when (key.status) {
        VaultKeyStatus.Checking -> if (key.checkFailed) "Sem resposta do serviço" else "Conferindo…"
        VaultKeyStatus.Valid -> "Válida"
        VaultKeyStatus.Rejected -> "Recusada"
    }

/** A situação que a tela pinta. */
enum class VaultStatusTone { Checking, Valid, Rejected, Failed }

fun vaultStatusTone(
    status: VaultKeyStatus,
    checkFailed: Boolean,
): VaultStatusTone =
    when (status) {
        VaultKeyStatus.Checking -> if (checkFailed) VaultStatusTone.Failed else VaultStatusTone.Checking
        VaultKeyStatus.Valid -> VaultStatusTone.Valid
        VaultKeyStatus.Rejected -> VaultStatusTone.Rejected
    }

/** Ainda pode mudar sozinha: conferindo, com o worker ainda tentando. */
fun vaultEntryPending(entry: VaultEntry): Boolean =
    listOfNotNull(entry.current, entry.candidate).any { it.status == VaultKeyStatus.Checking && !it.checkFailed }

private const val SECONDS_PER_MINUTE = 60L

/** Quanto esperar depois do limite de gravação, em minutos arredondados para cima. */
fun vaultWaitLabel(seconds: Long?): String {
    if (seconds == null) return "um pouco"
    val minutes = maxOf(1L, (seconds + SECONDS_PER_MINUTE - 1) / SECONDS_PER_MINUTE)
    return if (minutes == 1L) "1 minuto" else "$minutes minutos"
}

/** As mudanças de situação entre duas leituras da lista. */
fun vaultStatusAnnouncements(
    previous: List<SavedKey>,
    next: List<SavedKey>,
): List<String> {
    val before = previous.associateBy { it.name }
    return next.mapNotNull { saved -> before[saved.name]?.let { announcement(it.entry, saved.entry, saved.label) } }
}

/** O que mudou na situação das chaves de um serviço entre duas leituras; [service] é o nome que o leitor de tela diz. */
internal fun announcement(
    old: VaultEntry,
    entry: VaultEntry,
    service: String,
): String? {
    val current = entry.current
    val candidate = entry.candidate

    // `lastFour` nulo e vazio contam como o mesmo, como na assinatura do web.
    fun VaultKey?.changedFrom(other: VaultKey?) =
        this?.copy(lastFour = this.lastFour.orEmpty()) != other?.copy(lastFour = other.lastFour.orEmpty())

    if (candidate != null && old.candidate != null && candidate.changedFrom(old.candidate)) {
        return when {
            candidate.status == VaultKeyStatus.Rejected && current != null ->
                "$service: a chave nova foi recusada. A chave anterior continua valendo."
            candidate.status == VaultKeyStatus.Rejected -> "$service: chave recusada."
            candidate.status == VaultKeyStatus.Valid -> "$service: chave válida."
            candidate.checkFailed -> "$service: o serviço não respondeu à chave nova."
            else -> "$service: ${vaultStatusLabel(candidate)}."
        }
    }
    if (old.candidate != null && candidate == null && current?.status == VaultKeyStatus.Valid && current.changedFrom(old.current)) {
        val ending =
            current.lastFour
                ?.takeIf { it.isNotEmpty() }
                ?.let { ", ${VaultTexts.lastFour(it)}" }
                .orEmpty()
        return "$service: chave válida$ending."
    }
    if (current != null && old.current != null && current.changedFrom(old.current)) {
        return when (current.status) {
            VaultKeyStatus.Rejected -> "$service: a chave em uso foi recusada pelo serviço."
            VaultKeyStatus.Valid -> "$service: chave válida."
            VaultKeyStatus.Checking -> "$service: ${vaultStatusLabel(current)}."
        }
    }
    return null
}
