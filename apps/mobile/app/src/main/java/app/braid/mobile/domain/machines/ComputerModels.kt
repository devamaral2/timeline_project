package app.braid.mobile.domain.machines

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.util.Locale
import kotlin.math.floor
import kotlin.math.min

/*
 * As regras dos modelos que o computador roda na página "Provedores" e no seletor (spec #524, ticket #533): as de
 * `lib/machines/models.ts` do web, conferidas pelas fixtures `machines-models-rules`, `machines-models-catalog` e
 * `model-picker-local`. O Android lê o que o app do computador relatou e pede, de longe, baixar ou parar; o modelo pronto de um
 * computador ligado se escolhe no seletor da conversa (ADR 0093).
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

/** O botão de um modelo: baixar, parar o que baixa ou cancelar o pedido que o computador ainda não leu. */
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
    val state: ModelState,
    val ready: Boolean,
    /** Só enquanto baixa: 0 a 99. */
    val percent: Int?,
    /** "2,6 GB, roda bem", "Baixando 1,3 de 2,6 GB, 50%", "2,6 GB, pronto". */
    val status: String,
    val action: ModelAction?,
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

private fun statusOf(model: MachineModel): String {
    val size = formatGb(model.bytes)
    return when (model.state) {
        ModelState.Ready -> ComputerModelTexts.statusReady(size)
        ModelState.Downloading ->
            ComputerModelTexts.statusDownloading(formatGb(model.downloadedBytes ?: 0), size, percentOf(model) ?: 0)
        ModelState.Available -> ComputerModelTexts.statusAvailable(size, model.fit.text)
    }
}

/** Os computadores com modelos, os ligados primeiro (cada grupo na ordem da API). Computador sem modelo não é grupo. */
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
                machine.models.map { model ->
                    val pending = pendingText(model, machine.online)
                    ComputerModel(
                        key = "${machine.id}|${model.id}",
                        machineId = machine.id,
                        machineName = machine.name,
                        id = model.id,
                        name = model.name,
                        company = model.company,
                        companyId = model.companyId,
                        state = model.state,
                        ready = model.state == ModelState.Ready,
                        percent = percentOf(model),
                        status = statusOf(model),
                        action = actionOf(model, if (several) machine.name else null),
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
                        state = ModelState.Available,
                        ready = false,
                        percent = null,
                        status = ComputerModelTexts.gb(size),
                        action =
                            ModelAction(
                                ModelRequestAction.Download,
                                ComputerModelTexts.downloadLabel(model.name, size, null),
                                ComputerModelTexts.DOWNLOAD,
                            ),
                        pending = null,
                        failure = null,
                    )
                },
        ),
    )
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

/** Uma linha do grupo "No seu computador" do seletor de modelo. */
data class ComputerPickerRow(
    val key: String,
    val machineId: String,
    /** O id do modelo no catálogo do app (`MachineModel.id`). */
    val modelId: String,
    val name: String,
    val companyId: String,
    /** Na conversa, o modelo de um computador ligado se escolhe; o de um desligado só se vê. */
    val selectable: Boolean,
    /** Por que não se escolhe, quando o computador está desligado. */
    val reason: String?,
    /** "2,6 GB", e o computador quando há mais de um ou ele está desligado. */
    val detail: String,
)

data class ComputerPickerGroup(
    val title: String,
    /** O que a folha diz sob o título: onde escolher esses modelos, ou, na conversa, que a mensagem vai ao computador. */
    val explanation: String,
    val rows: List<ComputerPickerRow>,
)

/**
 * Os modelos prontos de cada computador, ou `null` sem nenhum (o grupo não aparece vazio). [choosable] é o seletor da conversa:
 * ali o modelo de um computador ligado se escolhe (ADR 0093); nos outros seletores (o modelo padrão, os agentes) só se vê.
 */
fun computerPickerGroup(
    machines: List<Machine>,
    choosable: Boolean = false,
): ComputerPickerGroup? {
    val withReady = machines.filter { machine -> machine.models.any { it.state == ModelState.Ready } }
    val ordered = withReady.filter { it.online } + withReady.filter { !it.online }
    val rows =
        ordered.flatMap { machine ->
            machine.models.filter { it.state == ModelState.Ready }.map { model ->
                ComputerPickerRow(
                    key = "${machine.id}|${model.id}",
                    machineId = machine.id,
                    modelId = model.id,
                    name = model.name,
                    companyId = model.companyId,
                    selectable = choosable && machine.online,
                    reason = ComputerModelTexts.PICKER_OFFLINE.takeIf { choosable && !machine.online },
                    detail =
                        ComputerModelTexts.pickerDetail(
                            formatGb(model.bytes),
                            if (ordered.size > 1) machine.name else null,
                            !machine.online,
                        ),
                )
            }
        }
    if (rows.isEmpty()) return null
    val explanation = if (choosable) ComputerModelTexts.PICKER_CHOOSABLE else ComputerModelTexts.PICKER_EXPLANATION
    return ComputerPickerGroup(ComputerModelTexts.PICKER_TITLE, explanation, rows)
}
