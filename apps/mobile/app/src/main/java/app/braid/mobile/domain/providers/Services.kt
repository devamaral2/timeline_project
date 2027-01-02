package app.braid.mobile.domain.providers

import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.findChoice
import app.braid.mobile.domain.chat.thinkLevel
import app.braid.mobile.domain.machines.COMPUTER_MODELS_ID
import app.braid.mobile.domain.machines.ComputerGroup
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.computerBadges
import app.braid.mobile.domain.machines.computerConnected
import app.braid.mobile.domain.machines.isMachineProviderId
import app.braid.mobile.domain.machines.localWayName
import app.braid.mobile.domain.machines.modelsSearchWords
import app.braid.mobile.domain.request.FREE_PROVIDER
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.effectiveEffort
import app.braid.mobile.domain.request.modelId
import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import java.util.Locale

/*
 * As regras da página "Provedores" (spec #509), as de `lib/providers/services.ts` do web, conferidas pelas
 * fixtures: que serviços existem, em que ordem, o que a busca acha e o que cada linha diz.
 */

/** O provedor do catálogo que entra por uma assinatura: a segunda via do serviço "OpenCode". */
private const val PLAN_PROVIDER = "opencode-go"
private const val OPENCODE_PROVIDER = "opencode"

private data class ServiceNames(
    val name: String,
    val of: String,
    val who: String,
    val by: String,
)

/** Os que o desenho põe na frente; os demais vêm depois, na ordem de nome em que o catálogo é publicado. */
private val ORDER = listOf("anthropic", "opencode", "openrouter", "groq", "openai", "xai", "google")

private val NAMES =
    mapOf(
        "anthropic" to ServiceNames("Anthropic", "da Anthropic", "a Anthropic", "Pela Anthropic"),
        "opencode" to ServiceNames("OpenCode", "do OpenCode Zen", "o OpenCode", "Pelo OpenCode Zen"),
        "openrouter" to ServiceNames("OpenRouter", "do OpenRouter", "o OpenRouter", "Pelo OpenRouter"),
        "groq" to ServiceNames("Groq", "da Groq", "a Groq", "Pela Groq"),
        "openai" to ServiceNames("OpenAI", "da OpenAI", "a OpenAI", "Pela OpenAI"),
        "xai" to ServiceNames("xAI", "da xAI", "a xAI", "Pela xAI"),
        "google" to ServiceNames("Google", "do Google", "o Google", "Pelo Google"),
    )

/** O que se digita para achar um serviço além do nome dele. */
private val ALIASES = mapOf("opencode" to "go zen plano", "xai" to "grok")

/** O Composio não é um provedor: a chave dele se salva em Conexões e não aparece na página Provedores (ADR 0094). */
const val COMPOSIO_SERVICE = "composio"

/** As ferramentas dos agentes que pedem uma chave da pessoa: não dão modelo, mas têm chave no mesmo vault. */
private val TOOL_NAMES =
    mapOf(
        "composio" to ServiceNames("Composio", "do Composio", "o Composio", ""),
        "exa" to ServiceNames("Exa", "da Exa", "a Exa", ""),
        "firecrawl" to ServiceNames("Firecrawl", "do Firecrawl", "o Firecrawl", ""),
        "github" to ServiceNames("GitHub", "do GitHub", "o GitHub", ""),
        "ai-memory" to ServiceNames("ai-memory", "do ai-memory", "o ai-memory", ""),
    )

/** As chaves do vault que não são de um provedor de modelos, no formato de um provedor sem modelos. */
fun toolProviders(entries: List<VaultEntry>): List<Provider> =
    entries.filter { it.name in TOOL_NAMES }.map {
        Provider(
            id = it.name,
            name = TOOL_NAMES.getValue(it.name).name,
            defaultModel = "",
            models = emptyList(),
            connected = it.current?.status == VaultKeyStatus.Valid,
            current = it.current,
            candidate = it.candidate,
        )
    }

/** As ferramentas que a página Provedores mostra: todas, menos o Composio. */
fun pageTools(entries: List<VaultEntry>): List<Provider> = toolProviders(entries.filter { it.name != COMPOSIO_SERVICE })

/** "da Anthropic", "do Composio": de quem é uma chave salva, na pergunta de remover. */
fun keyOwner(
    id: String,
    name: String,
): String = if (id == PLAN_PROVIDER) ProvidersTexts.PLAN_ACTION_OF else (NAMES[id] ?: TOOL_NAMES[id])?.of ?: "de $name"

/** Um serviço da lista: o que junta o provedor da chave, o do plano e o programa local. */
data class Service(
    val id: String,
    val name: String,
    /** "da Anthropic": nos rótulos da chave. */
    val of: String,
    /** "a Anthropic": na ajuda do formulário. */
    val who: String,
    /** "Pela Anthropic": no cartão "Modelo padrão". */
    val by: String,
    /** O provedor da chave de API. */
    val api: Provider?,
    /** O provedor do plano (OpenCode Go). */
    val plan: Provider?,
    /** Um programa local (Claude, OpenCode ou Codex) pronto num computador ligado da pessoa. */
    val local: Boolean,
    /** Entra em "Ligados": há chave em uso ou recusada, ou o programa local. Uma chave só conferindo ainda não conta. */
    val connected: Boolean,
    /** Só a linha "Modelos no computador" (spec #524): os computadores com modelos, e quantos computadores a pessoa tem na lista. */
    val computer: ComputerModelsInput? = null,
    /** Uma ferramenta dos agentes (Exa, GitHub...), que não dá modelo. */
    val tool: Boolean = false,
) {
    /** Uma API personalizada (ADR 0098): a pessoa a cadastrou, e a edita e remove aqui. */
    val custom: Boolean get() = api?.custom != null

    val providers: List<Provider> get() = listOfNotNull(api, plan)
}

/** O que a página sabe dos modelos dos computadores. */
data class ComputerModelsInput(
    val groups: List<ComputerGroup>,
    val machines: Int,
)

/** Uma chave que o serviço já aceitou um dia, ou que ele recusou. */
private val Provider.settled: Boolean get() = current != null || candidate?.status == VaultKeyStatus.Rejected

/**
 * [locals] são os serviços com um programa local pronto num computador ligado (`servicesWithLocalProgram`). Com [computer], a
 * linha "Modelos no computador" é a última do catálogo: vem do que os computadores relataram, não de um provedor.
 */
fun serviceList(
    all: List<Provider>,
    locals: List<String>,
    computer: ComputerModelsInput? = null,
): List<Service> {
    // Um computador da pessoa também vem entre os provedores (ADR 0107), mas não é um serviço que pede chave: os modelos dele
    // estão em "Modelos no computador".
    val providers = all.filterNot { isMachineProviderId(it.id) }
    val byId = providers.associateBy { it.id }
    val others = providers.map { it.id }.filter { it != PLAN_PROVIDER && it !in ORDER }
    val services =
        (ORDER + others).mapNotNull { id ->
            val api = byId[id]
            val plan = if (id == OPENCODE_PROVIDER) byId[PLAN_PROVIDER] else null
            val local = id in locals
            if (api == null && plan == null && !local) return@mapNotNull null
            val name = api?.name ?: id
            val tool = TOOL_NAMES[id]
            val names = tool ?: NAMES[id] ?: ServiceNames(name, "de $name", "o serviço", "Por $name")
            val connected = local || api?.settled == true || plan?.settled == true
            Service(id, names.name, names.of, names.who, names.by, api, plan, local, connected, tool = tool != null)
        }
    if (computer == null) return services
    val title = ComputerModelTexts.TITLE
    return services +
        Service(COMPUTER_MODELS_ID, title, title, title, title, null, null, false, computerConnected(computer.groups), computer)
}

/** O `\s` do JS, que o regex do Android não tem. */
private val SPACES = Regex("[\\s\\p{Z}\\uFEFF]+")
private val WORD_BREAKS = Regex("[\\s\\p{Z}\\uFEFF()]+")

/**
 * Cada termo é o início de uma palavra (acentos contam, como no desenho). Primeiro quem começa com o primeiro termo, depois
 * os ligados; no empate, a ordem.
 */
fun searchServices(
    services: List<Service>,
    query: String,
): List<Service> {
    val terms = query.lowercase(Locale.ROOT).split(SPACES).filter { it.isNotEmpty() }
    val first = terms.firstOrNull() ?: return emptyList()

    fun score(service: Service): Int =
        (if (service.name.lowercase(Locale.ROOT).startsWith(first)) 0 else 2) + (if (service.connected) 0 else 1)
    return services
        .filter { service ->
            val extra = service.computer?.let { modelsSearchWords(it.groups) } ?: ALIASES[service.id].orEmpty()
            val typed = "${service.name} $extra ${if (service.local) localWayName(service.id).orEmpty() else ""}"
            val words = typed.lowercase(Locale.ROOT).split(WORD_BREAKS)
            terms.all { term -> words.any { it.startsWith(term) } }
        }.sortedBy(::score)
}

/** A chave nova esperando o serviço; `NoAnswer` é quando o worker desistiu de perguntar. */
private enum class CandidateState { Checking, NoAnswer, Rejected }

private val VaultKey.candidateState: CandidateState?
    get() =
        when {
            status == VaultKeyStatus.Valid -> null
            status == VaultKeyStatus.Rejected -> CandidateState.Rejected
            checkFailed -> CandidateState.NoAnswer
            else -> CandidateState.Checking
        }

private val Provider.refused: Boolean
    get() =
        current?.status == VaultKeyStatus.Rejected || (current == null && candidate?.status == VaultKeyStatus.Rejected)

enum class BadgeIcon(
    val code: String,
) {
    Alert("alert"),
    Key("key"),
    Account("account"),
    Computer("computer"),
}

/** Um selo embaixo do nome do serviço; [mono] são os caracteres de uma chave, em letra de máquina. */
data class RowBadge(
    val text: String,
    val icon: BadgeIcon? = null,
    val mono: Boolean = false,
    val alert: Boolean = false,
)

fun rowBadges(service: Service): List<RowBadge> {
    service.computer?.let { computer ->
        return computerBadges(computer.groups).map { RowBadge(it.text, if (it.computer) BadgeIcon.Computer else null) }
    }
    val api = service.api
    val plan = service.plan
    val badges =
        buildList {
            if (service.providers.any { it.refused }) add(RowBadge(ProvidersTexts.REFUSED, BadgeIcon.Alert, alert = true))
            val apiKey = api?.current?.takeIf { !api.refused }
            if (apiKey != null) {
                val lastFour = apiKey.lastFour?.takeIf { it.isNotEmpty() }
                add(RowBadge(lastFour ?: ProvidersTexts.KEY_SAVED, BadgeIcon.Key, mono = lastFour != null))
            }
            if (plan?.current != null && !plan.refused) add(RowBadge(ProvidersTexts.PLAN_BADGE, BadgeIcon.Account))
            if (service.local) add(RowBadge(localWayName(service.id).orEmpty(), BadgeIcon.Computer))
        }
    if (badges.isNotEmpty()) return badges
    val pending = service.providers.map { it.candidate?.candidateState }
    return when {
        CandidateState.Checking in pending -> listOf(RowBadge(ProvidersTexts.CHECKING_BADGE))
        CandidateState.NoAnswer in pending -> listOf(RowBadge(ProvidersTexts.NO_ANSWER_BADGE))
        else -> listOf(RowBadge(ProvidersTexts.KEY_WAY))
    }
}

/** As duas vias de chave de um serviço: a de API e a do plano. */
enum class KeyWay(
    val code: String,
) {
    Key("key"),
    Plan("plan"),
}

/** O subtítulo de uma via de chave: a situação dela, ao lado do campo. */
data class WayStatus(
    val text: String,
    val alert: Boolean = false,
)

fun wayStatus(
    way: KeyWay,
    provider: Provider,
    tool: Boolean = false,
): WayStatus {
    val current = provider.current
    val next = provider.candidate?.candidateState
    if (current?.status == VaultKeyStatus.Rejected) {
        return if (next == CandidateState.Checking) WayStatus(ProvidersTexts.CHECKING) else WayStatus(ProvidersTexts.REJECTED, alert = true)
    }
    if (current == null) {
        return when (next) {
            CandidateState.Rejected -> WayStatus(ProvidersTexts.REJECTED, alert = true)
            CandidateState.NoAnswer ->
                WayStatus(if (provider.custom != null) CustomApiTexts.NO_ANSWER else ProvidersTexts.NO_ANSWER, alert = true)
            CandidateState.Checking -> WayStatus(ProvidersTexts.CHECKING)
            null ->
                WayStatus(
                    when {
                        way == KeyWay.Plan -> ProvidersTexts.PLAN_EMPTY
                        tool -> ProvidersTexts.TOOL_EMPTY
                        else -> ProvidersTexts.KEY_EMPTY
                    },
                )
        }
    }
    if (next == CandidateState.Rejected) return WayStatus(ProvidersTexts.NEW_REJECTED, alert = true)
    if (next == CandidateState.NoAnswer) return WayStatus(ProvidersTexts.NO_ANSWER_NEW, alert = true)
    val lastFour = current.lastFour?.takeIf { it.isNotEmpty() }
    val saved =
        when {
            lastFour == null -> ProvidersTexts.KEY_SAVED
            way == KeyWay.Plan -> ProvidersTexts.planEndsWith(lastFour)
            else -> ProvidersTexts.keyEndsWith(lastFour)
        }
    return WayStatus(if (next == CandidateState.Checking) ProvidersTexts.checkingNew(saved) else saved)
}

/** As chaves que ainda podem mudar sozinhas. */
fun pendingCheck(providers: List<Provider>): Boolean =
    providers.any { provider ->
        listOfNotNull(provider.current, provider.candidate).any { it.status == VaultKeyStatus.Checking && !it.checkFailed }
    }

private val VaultKey?.signature: String get() = this?.let { "${it.status}:${it.checkFailed}:${it.savedAt}" }.orEmpty()

/** O que mudou entre duas leituras, para o leitor de tela. */
fun serviceNews(
    previous: List<Service>,
    next: List<Service>,
): List<String> {
    val before = previous.flatMap { it.providers }.associateBy { it.id }
    return next.flatMap { service ->
        service.providers.mapNotNull { provider ->
            val old = before[provider.id] ?: return@mapNotNull null
            val current = provider.current
            val candidate = provider.candidate
            val changed = candidate.signature != old.candidate.signature
            val lost = current?.status == VaultKeyStatus.Rejected && old.current?.status == VaultKeyStatus.Valid
            when {
                current?.status == VaultKeyStatus.Valid && current.signature != old.current.signature ->
                    ProvidersTexts.linked(service.name)
                lost || (changed && candidate?.status == VaultKeyStatus.Rejected) -> ProvidersTexts.refusedNews(service.name)
                changed && candidate?.candidateState == CandidateState.NoAnswer -> ProvidersTexts.noAnswerNews(service.name)
                else -> null
            }
        }
    }
}

/** O cartão "Modelo padrão" da tela Agentes, ou o aviso no lugar dele. */
sealed interface CurrentModel {
    data class Model(
        val name: String,
        val detail: String,
    ) : CurrentModel

    data class Warning(
        val title: String,
        val text: String,
    ) : CurrentModel
}

/** O padrão como a escolha que o seletor abre. */
fun DefaultChoice.selection(): ModelSelection? {
    val provider = ModelProvider.fromCodeOrNull(provider) ?: return null
    return ModelSelection(provider, model, effort, noDataCollection = noDataCollection)
}

/** O nome que o seletor dá ao modelo; fora dele (sem chave, aposentado), o que o provedor publica. */
fun modelName(
    provider: String,
    model: String,
    providers: List<Provider>,
    companies: List<ModelCompany>,
): String {
    val selection = ModelProvider.fromCodeOrNull(provider)?.let { ModelSelection(it, model, ModelEffort.Medium) }
    val published =
        providers
            .firstOrNull { it.id == provider }
            ?.models
            ?.firstOrNull { it.id == model }
    return selection?.let { findChoice(companies, it) }?.model?.name ?: published?.name ?: model
}

/** `null` sem nada a dizer. A ordem é a de `decideModel`: o padrão da pessoa e, sem ele, o uso grátis. */
fun currentModel(
    chosen: DefaultModel,
    providers: List<Provider>,
    free: FreeUsage?,
    companies: List<ModelCompany> = emptyList(),
): CurrentModel? {
    val choice = chosen.choice
    if (choice == null || chosen.status == DefaultModelStatus.Unset) {
        if (free == null || free == FreeUsage.Off) return null
        if (free is FreeUsage.Limited && free.remaining <= 0) {
            return CurrentModel.Warning(ProvidersTexts.freeSpent(free.limit), ProvidersTexts.FREE_SPENT_TEXT)
        }
        val offered = free.modelId?.let { findChoice(companies, ModelSelection(FREE_PROVIDER, it, ModelEffort.Medium)) }
        return CurrentModel.Model(offered?.model?.name ?: ProvidersTexts.FREE_MODEL, ProvidersTexts.BY_APP)
    }
    val service = serviceList(providers, emptyList()).firstOrNull { choice.provider in it.providers.map(Provider::id) }
    val name = modelName(choice.provider, choice.model, providers, companies)
    if (chosen.status == DefaultModelStatus.MissingKey) {
        return CurrentModel.Warning(ProvidersTexts.noKeyTitle(name), ProvidersTexts.noKeyText(service?.of ?: "desse serviço"))
    }
    if (chosen.status == DefaultModelStatus.Retired) {
        return CurrentModel.Warning(ProvidersTexts.retiredTitle(name), ProvidersTexts.RETIRED_TEXT)
    }
    val by =
        when {
            // O computador não é um serviço da lista: o cartão diz o nome dele.
            isMachineProviderId(choice.provider) ->
                "No computador ${providers.firstOrNull { it.id == choice.provider }?.name ?: "da sua lista"}"
            service?.plan?.id == choice.provider -> "Pelo OpenCode Go"
            else -> service?.by ?: "Por outro serviço"
        }
    val efforts =
        providers
            .firstOrNull { it.id == choice.provider }
            ?.models
            ?.firstOrNull { it.id == choice.model }
            ?.efforts
            .orEmpty()
    val level =
        when {
            thinkLevel(efforts) != null ->
                if (choice.effort == ModelEffort.None) PickerTexts.DOES_NOT_THINK else PickerTexts.THINKS
            efforts.any { it != ModelEffort.None } -> PickerTexts.level(effectiveEffort(choice.effort, efforts).label)
            else -> ""
        }
    return CurrentModel.Model(name, if (level.isEmpty()) by else "$by, $level")
}
