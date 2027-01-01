package app.braid.mobile.domain.machines

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.util.Locale
import kotlin.math.floor
import kotlin.math.min

/*
 * As regras dos modelos que o computador roda na página "Provedores" (spec #524, ticket #533): as de `lib/machines/models.ts` do
 * web, conferidas pelas fixtures `machines-models-rules` e `machines-models-catalog`. O Android lê o que o computador relatou e
 * pede, de longe, baixar, parar ou excluir (ADR 0100); o modelo pronto de um computador ligado se escolhe no seletor como o de
 * qualquer provedor (ADR 0107).
 */

/** O id da linha "Modelos no computador" entre os serviços da página. */
const val COMPUTER_MODELS_ID = "computer-models"

/** Enquanto um modelo baixa ou um pedido espera o computador, o estado muda mais depressa: o `MACHINES_BUSY_POLL_MS` do web. */
const val MACHINES_BUSY_POLL_MS = 10_000L

private const val GB = 1e9
private const val PERCENT = 100
private const val MAX_PERCENT = 99

/** `1,3`: gigabytes (10^9 bytes) com vírgula e uma casa, como o `toFixed(1)` do JS (o valor exato do `double`, meio para cima). */
fun formatGb(bytes: Long): String = BigDecimal(bytes / GB).setScale(1, RoundingMode.HALF_UP).toPlainString().replace('.', ',')

/** Um botão de um modelo: baixar, parar o que baixa, cancelar o pedido que o computador ainda não leu ou excluir. */
data class ModelAction(
    val kind: ModelRequestAction,
    /** O nome acessível do botão. */
    val label: String,
    /** O texto que ele mostra. */
    val text: String,
)

/** Um modelo num computador, pronto para a tela. */
data class ComputerModel(
    /** `computador|modelo`: único na página. */
    val key: String,
    val machineId: String,
    val machineName: String,
    val id: String,
    val name: String,
    val company: String,
    val companyId: String,
    val bytes: Long,
    /** Uma frase sobre para que serve; nula no que veio do Ollama. */
    val description: String?,
    /** "2,6 GB no disco, 8 GB de RAM recomendados". */
    val needs: String,
    val state: ModelState,
    val ready: Boolean,
    /** Só enquanto baixa: 0 a 99. */
    val percent: Int?,
    /** Se roda bem, quanto já baixou ou que está pronto; nulo enquanto nenhum computador mediu o modelo. */
    val status: String?,
    val action: ModelAction?,
    /** Excluir o arquivo do computador ou, no que veio do Ollama e não está no disco, tirá-lo da lista. */
    val discard: ModelAction?,
    /** O pedido de longe que o computador ainda não leu, em palavras. */
    val pending: String?,
    /** Por que o último pedido não andou e o que fazer. */
    val failure: String?,
)

/** Um computador com o que ele tem de modelos. */
data class ComputerGroup(
    val machineId: String,
    val machineName: String,
    val online: Boolean,
    /** "ligado" ou "desligado, visto há 2 h". */
    val status: String,
    val models: List<ComputerModel>,
)

private fun percentOf(model: MachineModel): Int? {
    val done = model.downloadedBytes
    return if (model.state == ModelState.Downloading && done != null) {
        min(MAX_PERCENT.toDouble(), floor((done.toDouble() / model.bytes) * PERCENT)).toInt()
    } else {
        null
    }
}

private fun pendingText(
    model: MachineModel,
    online: Boolean,
): String? {
    val request = model.request ?: return null
    return when (request.action) {
        ModelRequestAction.Download ->
            if (online) ComputerModelTexts.REQUEST_DOWNLOAD_ON else ComputerModelTexts.REQUEST_DOWNLOAD_OFF
        ModelRequestAction.Stop ->
            if (online) ComputerModelTexts.REQUEST_STOP_ON else ComputerModelTexts.REQUEST_STOP_OFF
        ModelRequestAction.Delete ->
            if (online) ComputerModelTexts.REQUEST_DELETE_ON else ComputerModelTexts.REQUEST_DELETE_OFF
    }
}

private fun actionOf(
    model: MachineModel,
    machine: String?,
): ModelAction? {
    val size = formatGb(model.bytes)
    val requested = model.request?.action
    // Parar um download que o computador relata espera ele ler; cancelado antes de começar, dá para pedir de novo já.
    return when {
        requested == ModelRequestAction.Delete -> null
        requested == ModelRequestAction.Stop && model.state == ModelState.Downloading -> null
        requested == ModelRequestAction.Download ->
            ModelAction(ModelRequestAction.Stop, ComputerModelTexts.cancelLabel(model.name, machine), ComputerModelTexts.CANCEL_REQUEST)
        model.state == ModelState.Downloading ->
            ModelAction(ModelRequestAction.Stop, ComputerModelTexts.stopLabel(model.name, machine), ComputerModelTexts.STOP)
        model.state == ModelState.Available && model.fit != ModelFit.No ->
            ModelAction(
                ModelRequestAction.Download,
                ComputerModelTexts.downloadLabel(model.name, size, machine),
                ComputerModelTexts.DOWNLOAD,
            )
        else -> null
    }
}

private fun discardOf(
    model: MachineModel,
    machine: String?,
): ModelAction? {
    if (model.request?.action == ModelRequestAction.Delete) return null
    if (model.state == ModelState.Ready) {
        return ModelAction(ModelRequestAction.Delete, ComputerModelTexts.deleteLabel(model.name, machine), ComputerModelTexts.DELETE_MODEL)
    }
    // O sugerido fica sempre na lista; o do Ollama só está nela porque a pessoa o pediu.
    if (model.state != ModelState.Available ||
        model.request?.action == ModelRequestAction.Download ||
        !isOllamaModelId(model.id)
    ) {
        return null
    }
    return ModelAction(ModelRequestAction.Delete, ComputerModelTexts.dropLabel(model.name, machine), ComputerModelTexts.DELETE_MODEL)
}

private fun statusOf(model: MachineModel): String? =
    when (model.state) {
        ModelState.Ready -> ComputerModelTexts.STATUS_READY
        ModelState.Downloading ->
            ComputerModelTexts.statusDownloading(formatGb(model.downloadedBytes ?: 0), formatGb(model.bytes), percentOf(model) ?: 0)
        ModelState.Available -> model.fit?.text
    }

/** Primeiro o que a pessoa já tem, depois o que ela pediu do Ollama e, por fim, as sugestões (o `rankOf` do web). */
private fun rankOf(model: MachineModel): Int =
    when {
        model.state == ModelState.Ready -> 0
        model.description == null -> 1
        else -> 2
    }

/**
 * Os computadores com modelos, os ligados primeiro, e os modelos de cada um (`rankOf`; no empate, a ordem da API). Computador sem
 * modelo não é grupo.
 */
fun computerGroups(
    machines: List<Machine>,
    now: Instant,
): List<ComputerGroup> {
    val withModels = machines.filter { it.models.isNotEmpty() }
    val ordered = withModels.filter { it.online } + withModels.filter { !it.online }
    val several = ordered.size > 1
    return ordered.map { machine ->
        ComputerGroup(
            machineId = machine.id,
            machineName = machine.name,
            online = machine.online,
            status =
                if (machine.online) {
                    ComputerModelTexts.MACHINE_ON
                } else {
                    ComputerModelTexts.machineOff(seenText(machine.lastSeenAt, now))
                },
            models =
                machine.models.sortedBy(::rankOf).map { model ->
                    val pending = pendingText(model, machine.online)
                    ComputerModel(
                        key = "${machine.id}|${model.id}",
                        machineId = machine.id,
                        machineName = machine.name,
                        id = model.id,
                        name = model.name,
                        company = model.company,
                        companyId = model.companyId,
                        bytes = model.bytes,
                        description = model.description,
                        needs = ComputerModelTexts.needs(formatGb(model.bytes), model.ramGb),
                        state = model.state,
                        ready = model.state == ModelState.Ready,
                        percent = percentOf(model),
                        status = statusOf(model),
                        action = actionOf(model, if (several) machine.name else null),
                        discard = discardOf(model, if (several) machine.name else null),
                        pending = pending,
                        failure = model.failure?.takeIf { pending == null }?.let(ComputerModelTexts::failure),
                    )
                },
        )
    }
}

/** O grupo que mostra o catálogo antes de um computador relatar os modelos dele: não é de computador nenhum. */
private const val CATALOG_MACHINE = ""

fun isCatalogGroup(group: ComputerGroup): Boolean = group.machineId == CATALOG_MACHINE

fun isCatalogModel(model: ComputerModel): Boolean = model.machineId == CATALOG_MACHINE

/**
 * O que a linha lista: os modelos de cada computador ou, sem nenhum relatado, os do catálogo, para a pessoa ver o que dá para
 * baixar (`listedGroups` do web).
 */
fun listedGroups(
    groups: List<ComputerGroup>,
    catalog: List<CatalogModel>,
): List<ComputerGroup> {
    if (groups.isNotEmpty() || catalog.isEmpty()) return groups
    return listOf(
        ComputerGroup(
            machineId = CATALOG_MACHINE,
            machineName = "",
            online = false,
            status = "",
            models =
                catalog.map { model ->
                    val size = formatGb(model.bytes)
                    ComputerModel(
                        key = "|${model.id}",
                        machineId = CATALOG_MACHINE,
                        machineName = "",
                        id = model.id,
                        name = model.name,
                        company = model.company,
                        companyId = model.companyId,
                        bytes = model.bytes,
                        description = model.description,
                        needs = ComputerModelTexts.needs(size, model.ramGb),
                        state = ModelState.Available,
                        ready = false,
                        percent = null,
                        status = null,
                        action =
                            ModelAction(
                                ModelRequestAction.Download,
                                ComputerModelTexts.downloadLabel(model.name, size, null),
                                ComputerModelTexts.DOWNLOAD,
                            ),
                        discard = null,
                        pending = null,
                        failure = null,
                    )
                },
        ),
    )
}

/** Os computadores em que dá para baixar um modelo novo: os ligados ou, sem nenhum, os que ainda leem o pedido quando ligarem. */
fun downloadTargets(groups: List<ComputerGroup>): List<ComputerGroup> {
    val real = groups.filter { !isCatalogGroup(it) }
    val online = real.filter { it.online }
    return online.ifEmpty { real }
}

/** Um selo da linha: o nome do modelo pronto, "2 prontos" ou "Baixando 42%"; [computer] leva o ícone do computador. */
data class ComputerBadge(
    val text: String,
    val computer: Boolean = false,
)

/**
 * Os selos da linha fechada. Conta só o que está num computador ligado (o desligado não roda nada agora). Sem nada pronto nem
 * baixando, a linha convida a baixar.
 */
fun computerBadges(groups: List<ComputerGroup>): List<ComputerBadge> {
    val live = groups.filter { it.online }.flatMap { it.models }
    val ready = live.filter { it.ready }.map { it.name }.distinct()
    val downloading = live.filter { it.state == ModelState.Downloading }
    val badges =
        buildList {
            if (ready.isNotEmpty()) add(ComputerBadge(ComputerModelTexts.badgeReady(ready.size, ready.first()), computer = true))
            if (downloading.isNotEmpty()) {
                add(ComputerBadge(ComputerModelTexts.badgeDownloading(downloading.first().percent ?: 0, downloading.size)))
            }
        }
    if (badges.isNotEmpty()) return badges
    if (groups.any { group -> group.models.any { it.ready } }) return listOf(ComputerBadge(ComputerModelTexts.BADGE_OFF, computer = true))
    return listOf(ComputerBadge(ComputerModelTexts.BADGE_IDLE))
}

/** A linha entra em "Ligados" quando algum modelo está pronto num computador ligado. */
fun computerConnected(groups: List<ComputerGroup>): Boolean = groups.any { group -> group.online && group.models.any { it.ready } }

/** A nota de cima da linha aberta. [computers] é quantos computadores a pessoa tem na lista, com ou sem modelos. */
fun computerHint(
    groups: List<ComputerGroup>,
    computers: Int,
): String =
    when {
        groups.all(::isCatalogGroup) -> if (computers == 0) ComputerModelTexts.HINT_INSTALL else ComputerModelTexts.HINT_NO_MODELS
        groups.size == 1 -> ComputerModelTexts.hintOne(groups.first().machineName)
        else -> ComputerModelTexts.HINT_MANY
    }

/** O que a busca de serviços lê da linha, além do nome dela: "local baixar" e o nome de cada modelo. */
fun modelsSearchWords(groups: List<ComputerGroup>): String =
    (listOf(ComputerModelTexts.SEARCH_WORDS) + groups.flatMap { group -> group.models.map { it.name } }.distinct()).joinToString(" ")

/** O `\s` do JS, que o regex do Android não tem. */
private val TERM_BREAKS = Regex("[\\s\\p{Z}\\uFEFF]+")
private val NAME_BREAKS = Regex("[\\s\\p{Z}\\uFEFF()-]+")

private fun ComputerModel.matches(terms: List<String>): Boolean {
    if (terms.isEmpty()) return false
    val words = name.lowercase(Locale.ROOT).split(NAME_BREAKS).filter { it.isNotEmpty() }
    return terms.all { term -> words.any { it.startsWith(term) } }
}

/** Buscando o nome de um modelo, a linha lista só os que casam; se nenhum nome casa (a busca achou a linha), lista todos. */
fun narrowToQuery(
    groups: List<ComputerGroup>,
    query: String,
): List<ComputerGroup> {
    val terms = query.lowercase(Locale.ROOT).split(TERM_BREAKS).filter { it.isNotEmpty() }
    if (groups.none { group -> group.models.any { it.matches(terms) } }) return groups
    return groups.mapNotNull { group ->
        val models = group.models.filter { it.matches(terms) }
        if (models.isEmpty()) null else group.copy(models = models)
    }
}

/** Quantos modelos a linha mostra para a busca: a contagem soma os modelos que casaram, não a linha. */
fun searchCount(
    groups: List<ComputerGroup>,
    query: String,
): Int = narrowToQuery(groups, query).sumOf { it.models.size }
