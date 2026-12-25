package app.braid.mobile.domain.chat

import app.braid.mobile.domain.machines.ComputerPickerGroup
import app.braid.mobile.domain.request.CompanyModel
import app.braid.mobile.domain.request.FREE_PROVIDER
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelConnection
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.connectionOf
import app.braid.mobile.domain.request.effectiveEffort
import app.braid.mobile.domain.request.effectiveSelection
import java.text.Normalizer
import java.util.Locale

/*
 * As regras do seletor de modelo (spec #509), as de `lib/model-picker/rules.ts` do web, conferidas pelas fixtures
 * `model-picker`: o que cada alvo pode escolher, o que vale no pedido, que controle de esforço aparece, os blocos da lista e a
 * ordem da busca.
 */

/** De quem é o modelo que se escolhe. `Helper` é o Subagente; `Agent`, um agente que recebe pedidos. */
enum class PickerTargetKind(
    val code: String,
) {
    Conversation("conversation"),
    Default("default"),
    Router("router"),
    Checker("checker"),
    Helper("helper"),
    Agent("agent"),
}

data class PickerTarget(
    val kind: PickerTargetKind,
    /** O nome na tela; vazio num agente novo ainda sem nome. */
    val name: String,
    /** O id do ícone: um dos agentes, `conversation` ou `router`. */
    val icon: String,
    /** Qual dos prontos o agente é, quando é um. */
    val origin: String? = null,
)

/** Os prontos com o nome de fábrica se dizem "do programador"; renomeados ou criados, "de {nome}". */
private val FACTORY_NAMES =
    mapOf(
        "programmer" to "Programador",
        "researcher" to "Pesquisador",
        "reviewer" to "Revisor",
        "checker" to "Verificador",
        "helper" to "Subagente",
    )

fun pickerTitle(target: PickerTarget): String =
    when {
        target.kind == PickerTargetKind.Conversation -> "Modelo da conversa"
        target.kind == PickerTargetKind.Default -> "Modelo padrão"
        target.kind == PickerTargetKind.Router -> "Modelo do roteador"
        target.name.isEmpty() -> "Modelo do novo agente"
        FACTORY_NAMES[target.origin] == target.name -> "Modelo do ${target.name.lowercase(Locale.ROOT)}"
        else -> "Modelo de ${target.name}"
    }

/** O Roteador e o Verificador leem o que a pessoa escreve e o que vem de fora: só o que a regra de privacidade aceita. */
val PickerTargetKind.isRestricted: Boolean get() = this == PickerTargetKind.Router || this == PickerTargetKind.Checker

/**
 * As conexões que o alvo aceita, por empresa; modelo sem conexão e empresa sem modelo somem. [privateProviders] é o que o
 * servidor diz que garante a privacidade. O uso grátis só vale na conversa; o padrão da pessoa e o Subagente não aceitam o
 * Claude (local).
 */
fun allowedCompanies(
    companies: List<ModelCompany>,
    kind: PickerTargetKind,
    privateProviders: List<ModelProvider> = emptyList(),
): List<ModelCompany> {
    if (kind == PickerTargetKind.Conversation) return companies

    fun allowed(provider: ModelProvider): Boolean =
        when {
            kind.isRestricted -> provider in privateProviders
            (kind == PickerTargetKind.Default || kind == PickerTargetKind.Helper) && provider == ModelProvider.ClaudeCode -> false
            else -> provider != FREE_PROVIDER
        }
    return companies.mapNotNull { company ->
        val models =
            company.models.mapNotNull { model ->
                val connections = model.connections.filter { allowed(it.provider) }
                if (connections.isEmpty()) null else model.copy(connections = connections)
            }
        if (models.isEmpty()) null else company.copy(models = models)
    }
}

data class ModelEntry(
    val company: ModelCompany,
    val model: CompanyModel,
)

data class FoundChoice(
    val company: ModelCompany,
    val model: CompanyModel,
    val connection: ModelConnection,
)

/** Onde está uma escolha; `null` quando a conexão não é oferecida aqui. */
fun findChoice(
    companies: List<ModelCompany>,
    selection: ModelSelection,
): FoundChoice? {
    for (company in companies) {
        for (model in company.models) {
            val connection = model.connections.firstOrNull { it.offers(selection) }
            if (connection != null) return FoundChoice(company, model, connection)
        }
    }
    return null
}

private fun ModelConnection.offers(selection: ModelSelection): Boolean = provider == selection.provider && model == selection.model

fun connectionKey(
    provider: ModelProvider,
    model: String,
): String = "${provider.code}|$model"

private val ModelSelection.key: String get() = connectionKey(provider, model)

/** O que a pessoa pediu num alvo, além do que vai no pedido. Volta quando o modelo escolhido aceita. */
data class PickerMemory(
    /** O nível pedido (a conversa o guarda na própria escolha). */
    val effort: ModelEffort? = null,
    /** A conexão que a pessoa tocou. */
    val provider: ModelProvider? = null,
    /** "Pensar antes de responder" desligado (`true`) ou ligado, por modelo. */
    val thinkOff: Map<String, Boolean> = emptyMap(),
    /** Ultracode por conexão. */
    val ultracode: Map<ModelProvider, Boolean> = emptyMap(),
    /** Modo rápido por conexão e modelo ([connectionKey]). */
    val fast: Map<String, Boolean> = emptyMap(),
)

/** Um modelo que só liga ou desliga o pensamento ("Nenhum" e um nível): o nível que "ligado" manda. */
fun thinkLevel(efforts: List<ModelEffort>): ModelEffort? =
    if (efforts.size == 2 && ModelEffort.None in efforts) efforts.firstOrNull { it != ModelEffort.None } else null

/** A escolha como ela vale e vai no pedido: o nível efetivo e só as chaves que a conexão tem. */
fun sentSelection(
    asked: ModelSelection,
    companies: List<ModelCompany>,
    memory: PickerMemory = PickerMemory(),
): ModelSelection {
    val choice = findChoice(companies, asked)
    val think = choice?.let { thinkLevel(it.connection.efforts) }
    if (choice == null || think == null) return effectiveSelection(asked, companies)
    val off = memory.thinkOff[choice.model.id] ?: (asked.effort == ModelEffort.None)
    return effectiveSelection(asked.copy(effort = if (off) ModelEffort.None else think), companies)
}

data class Picked(
    val asked: ModelSelection,
    val memory: PickerMemory,
)

/** Guarda as chaves da escolha atual, para elas voltarem quando a pessoa voltar a este modelo ou conexão. */
private fun remember(
    asked: ModelSelection?,
    companies: List<ModelCompany>,
    memory: PickerMemory,
): PickerMemory {
    if (asked == null) return memory
    val connection = companies.connectionOf(asked) ?: return memory
    return memory.copy(
        fast = if (connection.fast) memory.fast + (asked.key to asked.fast) else memory.fast,
        ultracode = if (connection.ultracode) memory.ultracode + (asked.provider to asked.ultracode) else memory.ultracode,
    )
}

private fun through(
    connection: ModelConnection,
    effort: ModelEffort,
    memory: PickerMemory,
): ModelSelection =
    ModelSelection(
        provider = connection.provider,
        model = connection.model,
        effort = effort,
        fast = connection.fast && memory.fast[connectionKey(connection.provider, connection.model)] == true,
        ultracode = connection.ultracode && memory.ultracode[connection.provider] == true,
    )

/**
 * Outro modelo: a conexão pedida (a tocada, ou a da escolha atual) se ele a oferece, senão a primeira; a pedida fica
 * guardada e volta num modelo que a tem. O nível pedido segue o mesmo. Tocar no modelo que já está escolhido não muda nada.
 */
fun chooseEntry(
    asked: ModelSelection?,
    model: CompanyModel,
    companies: List<ModelCompany>,
    memory: PickerMemory,
): Picked? {
    if (asked != null && model.connections.any { it.offers(asked) }) return null
    val wanted = memory.provider ?: asked?.provider
    val connection = model.connections.firstOrNull { it.provider == wanted } ?: model.connections.firstOrNull() ?: return null
    val next = remember(asked, companies, memory).copy(provider = wanted)
    return Picked(through(connection, asked?.effort ?: memory.effort ?: ModelEffort.Medium, next), next)
}

fun chooseConnection(
    asked: ModelSelection,
    connection: ModelConnection,
    companies: List<ModelCompany>,
    memory: PickerMemory,
): Picked {
    val next = remember(asked, companies, memory).copy(provider = connection.provider)
    return Picked(through(connection, asked.effort, next), next)
}

fun chooseLevel(
    asked: ModelSelection,
    effort: ModelEffort,
    memory: PickerMemory,
): Picked = Picked(asked.copy(effort = effort), memory.copy(effort = effort))

/** "Pensar antes de responder" num modelo. O nível pedido não muda: ele volta num modelo com degraus. */
fun chooseThinking(
    asked: ModelSelection,
    modelId: String,
    on: Boolean,
    memory: PickerMemory,
): Picked = Picked(asked, memory.copy(thinkOff = memory.thinkOff + (modelId to !on)))

enum class PickerSwitchId { Ultracode, Fast }

fun chooseSwitch(
    asked: ModelSelection,
    id: PickerSwitchId,
    on: Boolean,
    memory: PickerMemory,
): Picked =
    when (id) {
        PickerSwitchId.Fast -> Picked(asked.copy(fast = on), memory.copy(fast = memory.fast + (asked.key to on)))
        PickerSwitchId.Ultracode ->
            Picked(asked.copy(ultracode = on), memory.copy(ultracode = memory.ultracode + (asked.provider to on)))
    }

data class StoredView(
    val asked: ModelSelection?,
    val memory: PickerMemory,
)

/**
 * O modelo que o servidor guardou (um agente, o Roteador ou o padrão), com o que a pessoa pediu nesta sessão: o nível pedido
 * vale enquanto resulta no que está guardado; mudado por outro caminho, vale o guardado.
 */
fun storedView(
    stored: ModelSelection?,
    companies: List<ModelCompany>,
    memory: PickerMemory,
): StoredView {
    if (stored == null) return StoredView(null, memory)
    val choice = findChoice(companies, stored) ?: return StoredView(stored, memory)
    val next = remember(stored, companies, memory)
    if (thinkLevel(choice.connection.efforts) != null) {
        val off = stored.effort == ModelEffort.None
        return StoredView(
            stored.copy(effort = memory.effort ?: if (off) ModelEffort.Medium else stored.effort),
            next.copy(thinkOff = next.thinkOff + (choice.model.id to off)),
        )
    }
    val wanted = memory.effort
    val keeps = wanted != null && effectiveEffort(wanted, choice.connection.efforts) == stored.effort
    return StoredView(if (keeps) stored.copy(effort = checkNotNull(wanted)) else stored, next)
}

sealed interface EffortControl {
    data class Text(
        val text: String,
    ) : EffortControl

    data class Think(
        val on: Boolean,
    ) : EffortControl

    data class Steps(
        val levels: List<ModelEffort>,
        val chosen: ModelEffort,
    ) : EffortControl
}

/** O que a conversa usa agora, para quem a segue. */
data class Followed(
    val sent: ModelSelection,
    val companies: List<ModelCompany>,
)

/** O nível que vale, por extenso: "esforço médio", "pensa antes", "sem pensar antes" ou nada. */
fun levelText(
    sent: ModelSelection,
    companies: List<ModelCompany>,
): String {
    val efforts = findChoice(companies, sent)?.connection?.efforts
    return when {
        efforts != null && thinkLevel(efforts) != null ->
            if (sent.effort == ModelEffort.None) PickerTexts.DOES_NOT_THINK else PickerTexts.THINKS
        efforts != null && efforts.all { it == ModelEffort.None } -> ""
        else -> PickerTexts.level(sent.effort.label)
    }
}

fun effortControl(
    kind: PickerTargetKind,
    asked: ModelSelection?,
    companies: List<ModelCompany>,
    memory: PickerMemory,
    conversation: Followed?,
): EffortControl {
    if (kind.isRestricted) return EffortControl.Text(PickerTexts.PRIVACY)
    if (asked == null) {
        if (kind == PickerTargetKind.Default) return EffortControl.Text("")
        val level = conversation?.let { levelText(it.sent, it.companies) }.orEmpty()
        return EffortControl.Text(PickerTexts.follows(level))
    }
    val choice = findChoice(companies, asked) ?: return EffortControl.Text(PickerTexts.UNAVAILABLE)
    val efforts = ModelEffort.entries.filter { it in choice.connection.efforts }
    val sent = sentSelection(asked, companies, memory)
    if (thinkLevel(efforts) != null) return EffortControl.Think(sent.effort != ModelEffort.None)
    if (efforts.size > 1) return EffortControl.Steps(efforts, sent.effort)
    val only = efforts.firstOrNull()
    return EffortControl.Text(
        if (only != null && only != ModelEffort.None) PickerTexts.alwaysEffort(only.label) else PickerTexts.NO_EFFORT,
    )
}

data class PickerSwitch(
    val id: PickerSwitchId,
    val label: String,
    val hint: String,
    val on: Boolean,
)

/** Ultracode e Modo rápido, só onde a conexão os tem e em quem tem modelo próprio e não é restrito. */
fun pickerSwitches(
    kind: PickerTargetKind,
    asked: ModelSelection?,
    companies: List<ModelCompany>,
): List<PickerSwitch> {
    if (asked == null || kind.isRestricted) return emptyList()
    val connection = companies.connectionOf(asked) ?: return emptyList()
    return listOfNotNull(
        PickerSwitch(PickerSwitchId.Ultracode, PickerTexts.ULTRACODE, PickerTexts.ULTRACODE_HINT, asked.ultracode)
            .takeIf { connection.ultracode },
        PickerSwitch(PickerSwitchId.Fast, PickerTexts.FAST, PickerTexts.FAST_HINT, asked.fast).takeIf { connection.fast },
    )
}

data class PickerSubtitle(
    /** A empresa do modelo, para o logo; ausente sem modelo. */
    val company: String? = null,
    val name: String,
    /** A conexão, ou "da conversa". */
    val detail: String? = null,
)

fun pickerSubtitle(
    kind: PickerTargetKind,
    asked: ModelSelection?,
    companies: List<ModelCompany>,
    conversation: Followed?,
): PickerSubtitle {
    if (asked != null) {
        val choice = findChoice(companies, asked) ?: return PickerSubtitle(name = asked.model, detail = asked.provider.code)
        return PickerSubtitle(choice.company.id, choice.model.name, choice.connection.name)
    }
    if (kind.isRestricted || kind == PickerTargetKind.Default) return PickerSubtitle(name = PickerTexts.APP_MODEL)
    val followed = conversation?.let { findChoice(it.companies, it.sent) }
    if (followed != null) return PickerSubtitle(followed.company.id, followed.model.name, PickerTexts.OF_CONVERSATION)
    return PickerSubtitle(name = PickerTexts.FOLLOW_CONVERSATION)
}

const val IN_USE_BLOCK = "in-use"
const val FAVORITES_BLOCK = "favorites"

/** O grupo "No seu computador": os modelos prontos dos computadores; na conversa se escolhem (ADR 0093), nos demais seletores só se leem. */
const val COMPUTER_BLOCK = "computer"

/** Um bloco da lista única: "Em uso", "Favoritos" ou uma empresa. */
data class ModelBlock(
    val id: String,
    val name: String,
    val rows: List<ModelEntry>,
    /** A contagem no cabeçalho; "Em uso" não tem. */
    val count: Int?,
    /** As linhas levam o logo: fora do bloco da empresa não se sabe de quem é. */
    val logos: Boolean,
    /** Itens da lista, depois do cabeçalho, que não são [rows]: no grupo do computador, a explicação e os modelos dele. */
    val extra: Int = 0,
)

/**
 * O grupo "No seu computador" logo depois dos favoritos, na faixa como na lista. Sem [group] (nenhum modelo pronto, sem computador
 * ou a leitura falhou) os blocos ficam como estão.
 */
fun withComputerBlock(
    blocks: List<ModelBlock>,
    group: ComputerPickerGroup?,
): List<ModelBlock> {
    if (group == null) return blocks
    val at = blocks.indexOfFirst { it.id == FAVORITES_BLOCK }.let { if (it < 0) 0 else it + 1 }
    val computer = ModelBlock(COMPUTER_BLOCK, group.title, emptyList(), group.rows.size, logos = false, extra = 1 + group.rows.size)
    return blocks.take(at) + computer + blocks.drop(at)
}

/** Os blocos da lista: "Em uso" (só se o escolhido não é favorito), os favoritos na ordem guardada e as empresas. */
fun modelBlocks(
    companies: List<ModelCompany>,
    favorites: List<String>,
    chosen: String?,
): List<ModelBlock> {
    val entries = companies.flatMap { company -> company.models.map { it.id to ModelEntry(company, it) } }.toMap()
    val starred = favorites.mapNotNull { entries[it] }
    val inUse = chosen?.takeIf { it !in favorites }?.let { entries[it] }
    return buildList {
        if (inUse != null) add(ModelBlock(IN_USE_BLOCK, PickerTexts.IN_USE, listOf(inUse), count = null, logos = true))
        add(ModelBlock(FAVORITES_BLOCK, PickerTexts.FAVORITES, starred, starred.size, logos = true))
        for (company in companies) {
            val rows = company.models.map { ModelEntry(company, it) }
            add(ModelBlock(company.id, company.name, rows, company.models.size, logos = false))
        }
    }
}

/** O bloco que está no alto da lista rolada até [scrollTop]; [tops] (bloco e posição) em ordem. */
fun blockAtScroll(
    tops: List<Pair<String, Float>>,
    scrollTop: Float,
    slack: Float = 8f,
): String? = tops.lastOrNull { (_, top) -> top <= scrollTop + slack }?.first ?: tops.firstOrNull()?.first

private val MARKS = Regex("\\p{M}+")

/** O `\s` do JavaScript. */
private val SPACES = Regex("[\\s\\p{Z}\\uFEFF]+")
private val WORD_BREAKS = Regex("[\\s\\p{Z}\\uFEFF-]+")
private val FAMILY = Regex("^(claude|gpt|gemini|grok|llama|nova|qwen|kimi|glm|minimax|deepseek|mistral|nemotron)[\\s\\p{Z}\\uFEFF-]*")
private val NEWEST = Regex("\\(mais novo\\)|\\blatest$", RegexOption.IGNORE_CASE)

/** Sem acento e sem caixa. */
private fun normalize(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").lowercase(Locale.ROOT)

/** Um apelido que aponta para o modelo mais novo de uma família fica depois dos modelos de verdade. */
private fun isAlias(model: CompanyModel): Boolean = NEWEST.containsMatchIn(model.name) || model.connections.all { it.model.startsWith("~") }

const val SEARCH_LIMIT = 60

/**
 * A busca: cada termo é um trecho de "empresa nome", sem acento. Primeiro (menor soma): os favoritos; depois quem tem os
 * termos no início das palavras, quem tem um termo no início do nome curto e quem não é um apelido; no empate, o catálogo.
 */
fun searchModels(
    companies: List<ModelCompany>,
    favorites: List<String>,
    query: String,
): List<ModelEntry> {
    val terms = normalize(query).split(SPACES).filter { it.isNotEmpty() }
    if (terms.isEmpty()) return emptyList()
    val found = mutableListOf<Pair<ModelEntry, Int>>()
    for (company in companies) {
        for (model in company.models) {
            val text = normalize("${company.name} ${model.name}")
            if (!terms.all { it in text }) continue
            val words = text.split(WORD_BREAKS)
            val short = normalize(model.name).replace(FAMILY, "")
            var score = if (model.id in favorites) 0 else 200
            if (!terms.all { term -> words.any { it.startsWith(term) } }) score += 120
            if (terms.none { short.startsWith(it) }) score += 20
            if (isAlias(model)) score += 90
            found += ModelEntry(company, model) to score
        }
    }
    // A ordenação é estável: no empate vale a posição no catálogo.
    return found.sortedBy { it.second }.take(SEARCH_LIMIT).map { it.first }
}

/** Guarda ou tira um modelo dos favoritos, na ordem em que foram guardados. */
fun toggleFavoriteId(
    favorites: List<String>,
    modelId: String,
): List<String> = if (modelId in favorites) favorites - modelId else favorites + modelId
