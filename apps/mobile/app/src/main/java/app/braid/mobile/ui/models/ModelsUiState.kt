package app.braid.mobile.ui.models

import androidx.compose.runtime.Immutable
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgentsState
import app.braid.mobile.domain.chat.ModelSelectorState
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.allowedCompanies
import app.braid.mobile.domain.machines.LocalWay
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.ModelState
import app.braid.mobile.domain.machines.SERVICE_PROGRAM
import app.braid.mobile.domain.machines.computerGroups
import app.braid.mobile.domain.machines.localWays
import app.braid.mobile.domain.machines.searchCount
import app.braid.mobile.domain.machines.servicesWithLocalProgram
import app.braid.mobile.domain.providers.ComputerModelsInput
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.DefaultModelStatus
import app.braid.mobile.domain.providers.ModelsTexts
import app.braid.mobile.domain.providers.OfferedServices
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.providers.agentsSummary
import app.braid.mobile.domain.providers.currentModel
import app.braid.mobile.domain.providers.offeredServices
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.providers.searchServices
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.ui.picker.EmbeddedPick
import app.braid.mobile.ui.secret.SecretDraft
import java.time.Instant

enum class ModelsPhase { Loading, Ready, Failed, Expired }

/** O que a página sabe dos computadores: ainda lendo, não deu para ler, ou a lista (que pode ser vazia). */
sealed interface MachinesState {
    data object Loading : MachinesState

    data object Failed : MachinesState

    data class Ready(
        val machines: List<Machine>,
    ) : MachinesState
}

/** A confirmação de remover um computador. */
data class MachineRemoval(
    val machine: Machine,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

/** Onde o foco volta depois da confirmação: no botão de remover de onde se saiu, ou no título da seção quando a linha saiu. */
sealed interface MachineFocus {
    data object Title : MachineFocus

    data class Remove(
        val id: String,
    ) : MachineFocus
}

/** A linha aberta e a seção em que ela estava ao abrir. */
data class OpenRow(
    val id: String,
    val connected: Boolean,
)

/**
 * O formulário de chave aberto. O digitado só existe em [draft], na memória: nada dele vai a estado salvo, log ou rede além
 * do envio. [sent] é quando a chave deste formulário está sendo conferida.
 */
data class KeyForm(
    val provider: String,
    val draft: SecretDraft = SecretDraft(""),
    val saving: Boolean = false,
    val sent: Boolean = false,
    val problem: String? = null,
)

/** O que o formulário diz e se "Ligar" está disponível. */
data class KeyFormView(
    val message: String?,
    val button: String,
    val enabled: Boolean,
)

/** A leitura do formulário diante do que o provedor diz da chave enviada, como no `key-form.tsx` do web. */
fun KeyForm.view(
    entry: Provider,
    canSave: Boolean,
): KeyFormView {
    val waiting = entry.candidate.takeIf { sent && draft.value.isEmpty() }
    val checking = waiting?.status == VaultKeyStatus.Checking && !waiting.checkFailed
    val answer =
        when {
            waiting?.status == VaultKeyStatus.Rejected ->
                if (entry.current != null) ModelsTexts.REFUSED_KEEPING_NEXT else ModelsTexts.REFUSED_NEXT
            waiting?.checkFailed == true -> ModelsTexts.NO_ANSWER_NEXT
            else -> null
        }
    val button =
        when {
            saving -> ModelsTexts.CONNECTING
            checking -> ModelsTexts.CONFIRMING
            else -> ModelsTexts.CONNECT
        }
    val enabled = canSave && !saving && !checking && draft.value.trim().length >= VAULT_KEY_MIN_LENGTH
    return KeyFormView(problem ?: answer, button, enabled)
}

/** A confirmação de remover uma chave; [of] é "da Anthropic". */
data class KeyRemoval(
    val provider: String,
    val of: String,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

@Immutable
data class ModelsUiState(
    val phase: ModelsPhase = ModelsPhase.Loading,
    val catalog: ProvidersCatalog? = null,
    val chosen: DefaultModel? = null,
    /** O uso grátis; `null` quando não deu para ler, e a página segue sem o saldo. */
    val free: FreeUsage? = null,
    /** As opções do seletor: dizem o nome do modelo em uso e o que "Trocar" oferece. */
    val selector: ModelSelectorState = ModelSelectorState(),
    /** A primeira leitura das opções já voltou, com ou sem elas. */
    val optionsRead: Boolean = false,
    val agents: PersonAgentsState = PersonAgentsState(),
    val machines: MachinesState = MachinesState.Loading,
    val machineRemoval: MachineRemoval? = null,
    val machineFocus: MachineFocus? = null,
    /** O relógio do "visto há": o instante da última leitura dos computadores. */
    val now: Instant = Instant.EPOCH,
    /** Os pedidos de baixar e parar a caminho (`computador|modelo`): o botão deles espera. */
    val sending: Set<String> = emptySet(),
    /** A falha do último pedido da pessoa, por modelo (`computador|modelo`). */
    val modelErrors: Map<String, String> = emptyMap(),
    /** O modelo (`computador|modelo`) que recebe o foco depois de um pedido: o botão que tomou o lugar, ou a linha dele. */
    val modelFocus: String? = null,
    val query: String = "",
    val open: OpenRow? = null,
    val showAll: Boolean = false,
    val form: KeyForm? = null,
    val removal: KeyRemoval? = null,
    val picking: EmbeddedPick? = null,
    val savingModel: Boolean = false,
    val modelFailed: Boolean = false,
    /** O que o leitor de tela anuncia. */
    val announcement: String = "",
    val refreshing: Boolean = false,
    /** A linha de serviço que deve receber o foco: a que apareceu com "Ver todos" ou a de onde a chave saiu. */
    val focusRow: String? = null,
) {
    val loaded: Boolean get() = phase == ModelsPhase.Ready && catalog != null && optionsRead

    val providers: List<Provider> get() = catalog?.providers.orEmpty()

    /** Os computadores lidos; vazio enquanto lê ou quando não deu para ler. */
    val computers: List<Machine> get() = (machines as? MachinesState.Ready)?.machines.orEmpty()

    /** Enquanto um modelo baixa ou um pedido espera o computador, o estado muda mais depressa e a página relê mais vezes. */
    val computersBusy: Boolean
        get() = computers.any { machine -> machine.models.any { it.state == ModelState.Downloading || it.request != null } }

    val services: List<Service> by lazy {
        serviceList(
            providers,
            servicesWithLocalProgram(computers),
            ComputerModelsInput(computerGroups(computers, now), computers.size),
        )
    }

    /** O programa local deste serviço em cada computador da pessoa que o conhece. */
    fun localWaysOf(service: Service): List<LocalWay> = SERVICE_PROGRAM[service.id]?.let { localWays(it, computers) }.orEmpty()

    /** Em "Ligados"? A linha aberta não muda de seção enquanto o formulário está aberto ou a chave confere. */
    fun sectionOf(service: Service): Boolean {
        val row = open?.takeIf { it.id == service.id } ?: return service.connected
        return if (form != null || pendingCheck(service.providers)) row.connected else service.connected
    }

    val linked: List<Service> get() = services.filter { sectionOf(it) }

    /** O grátis acabou e não há padrão: a linha dos modelos do computador convida a instalar o app. */
    val spent: Boolean
        get() {
            val unset = chosen?.choice == null || chosen.status == DefaultModelStatus.Unset
            return unset && free is FreeUsage.Limited && free.remaining <= 0
        }

    private val offered: OfferedServices get() = offeredServices(services.filter { !sectionOf(it) }, spent)

    /** O que "Para ligar" mostra. */
    val suggested: List<Service>
        get() {
            val all = offered.all
            return if (showAll) all else all.filterIndexed { index, service -> index < offered.shown || service.id == open?.id }
        }

    /** O primeiro serviço que "Ver todos os serviços" mostra; `null` sem o botão. */
    val nextHidden: Service? get() = if (showAll) null else offered.all.firstOrNull { it !in suggested }

    val searching: Boolean get() = query.isNotBlank()

    /** O melhor primeiro. */
    val results: List<Service> get() = if (searching) searchServices(services, query) else emptyList()

    /** A contagem soma os modelos do computador que casaram, não a linha deles. */
    val resultCount: Int
        get() =
            results.sumOf { service ->
                val computer = service.computer
                when {
                    computer == null -> 1
                    computer.groups.isEmpty() -> 1
                    else -> searchCount(computer.groups, query)
                }
            }

    /** "Trocar" só existe quando há modelo para escolher. */
    val pickable: Boolean
        get() {
            val picker = selector.picker ?: return false
            return allowedCompanies(picker.options.companies, PickerTargetKind.Default).isNotEmpty()
        }

    val card: CurrentModel?
        get() {
            val current = chosen ?: return null
            return currentModel(current, providers, free, selector.options?.companies.orEmpty())
                ?: CurrentModel.Model(ModelsTexts.NO_MODEL, ModelsTexts.NO_MODEL_DETAIL).takeIf { pickable }
        }

    val agentsSummary: String
        get() =
            agents.data?.let { agentsSummary(it.agents) }
                ?: if (agents.failed) ModelsTexts.AGENTS_FAILED else ModelsTexts.AGENTS_LOADING

    /** Os ícones à direita da linha "Agentes": os quatro últimos que recebem pedidos. */
    val receivers: List<PersonAgent>
        get() =
            agents.data
                ?.agents
                .orEmpty()
                .filter { it.kind == PersonAgentKind.Receiver }
                .takeLast(4)
}
