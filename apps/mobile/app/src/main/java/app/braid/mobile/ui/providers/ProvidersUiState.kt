package app.braid.mobile.ui.providers

import androidx.compose.runtime.Immutable
import app.braid.mobile.domain.chat.ModelSelectorState
import app.braid.mobile.domain.machines.CatalogModel
import app.braid.mobile.domain.machines.ComputerGroup
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.LocalWay
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.ModelState
import app.braid.mobile.domain.machines.OllamaModel
import app.braid.mobile.domain.machines.OllamaTags
import app.braid.mobile.domain.machines.SERVICE_PROGRAM
import app.braid.mobile.domain.machines.claudeOnHost
import app.braid.mobile.domain.machines.computerGroups
import app.braid.mobile.domain.machines.downloadTargets
import app.braid.mobile.domain.machines.listedGroups
import app.braid.mobile.domain.machines.localWays
import app.braid.mobile.domain.machines.searchCount
import app.braid.mobile.domain.machines.servicesWithLocalProgram
import app.braid.mobile.domain.providers.ComputerModelsInput
import app.braid.mobile.domain.providers.CustomApiDraft
import app.braid.mobile.domain.providers.CustomApiProblem
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersCatalog
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.providers.pendingCheck
import app.braid.mobile.domain.providers.searchServices
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultInvalidKeyException
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultNotReadyException
import app.braid.mobile.domain.vault.VaultRateLimitException
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.ui.secret.SecretDraft
import java.time.Instant

enum class ProvidersPhase { Loading, Ready, Failed, Expired }

/** O que a página sabe dos computadores: ainda lendo, não deu para ler, ou a lista (que pode ser vazia). */
sealed interface MachinesState {
    data object Loading : MachinesState

    data object Failed : MachinesState

    data class Ready(
        val machines: List<Machine>,
        /** O que o app do computador instala: a linha "Modelos no computador" o lista mesmo sem computador (ADR 0093). */
        val catalog: List<CatalogModel>,
    ) : MachinesState
}

/** A confirmação de remover um computador. */
data class MachineRemoval(
    val machine: Machine,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

/** A confirmação de excluir um modelo pronto: o arquivo sai do computador, e o pedido só vai depois do "Excluir o modelo". */
data class ModelRemoval(
    val model: ComputerModel,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

/** Uma leitura do Ollama: lendo, o texto de quando não deu, ou a resposta. */
sealed interface OllamaRead<out T> {
    data object Loading : OllamaRead<Nothing>

    data class Failed(
        val text: String,
    ) : OllamaRead<Nothing>

    data class Ready<T>(
        val value: T,
    ) : OllamaRead<T>
}

/** A família aberta da busca: o nome dela e as versões, que se leem ao abrir. [all]: a pessoa pediu as outras versões. */
data class OllamaFamily(
    val name: String,
    val versions: OllamaRead<OllamaTags> = OllamaRead.Loading,
    val all: Boolean = false,
)

/** A busca de outros modelos no Ollama (ADR 0100), dentro da linha "Modelos no computador". */
data class OllamaSearch(
    /** O que está no campo; a busca só sai com [app.braid.mobile.domain.machines.MIN_OLLAMA_QUERY] letras ou mais. */
    val query: String = "",
    /** Nulo enquanto o texto é curto demais para buscar: a lista dos modelos fica no lugar dos resultados. */
    val found: OllamaRead<List<OllamaModel>>? = null,
    val open: OllamaFamily? = null,
    /** O computador em que a pessoa escolheu baixar; nulo, o primeiro. */
    val target: String? = null,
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
 * O formulário de chave de uma via, à vista na linha aberta. O digitado só existe em [draft], na memória: nada dele vai a estado
 * salvo, log ou rede além do envio. O OpenCode tem duas vias (a chave e o plano) e cada uma tem o seu.
 */
data class KeyForm(
    val provider: String,
    val draft: SecretDraft = SecretDraft(""),
    val saving: Boolean = false,
    val problem: String? = null,
)

/** O que o formulário diz e se "Salvar" está disponível. */
data class KeyFormView(
    val message: String?,
    val button: String,
    val enabled: Boolean,
)

/**
 * A leitura do formulário diante do que o provedor diz da chave enviada, como no `key-form.tsx` do web. [sent]: a chave
 * deste formulário está sendo conferida.
 */
fun KeyForm.view(
    entry: Provider,
    canSave: Boolean,
    sent: Boolean,
): KeyFormView {
    val waiting = entry.candidate.takeIf { sent && draft.value.isEmpty() }
    val checking = waiting?.status == VaultKeyStatus.Checking && !waiting.checkFailed
    val answer =
        when {
            waiting?.status == VaultKeyStatus.Rejected ->
                if (entry.current != null) ProvidersTexts.REFUSED_KEEPING_NEXT else ProvidersTexts.REFUSED_NEXT
            waiting?.checkFailed == true ->
                if (entry.custom != null) CustomApiTexts.NO_ANSWER_NEXT else ProvidersTexts.NO_ANSWER_NEXT
            else -> null
        }
    val button =
        when {
            saving -> ProvidersTexts.SAVING
            checking -> ProvidersTexts.CONFIRMING
            else -> ProvidersTexts.SAVE
        }
    val enabled = canSave && !saving && !checking && draft.value.trim().length >= VAULT_KEY_MIN_LENGTH
    return KeyFormView(problem ?: answer, button, enabled)
}

/** O que dizer junto do campo quando a chave não foi salva. */
internal fun keySaveFailure(failure: Exception): String =
    when (failure) {
        is VaultRateLimitException -> ProvidersTexts.rateLimited(vaultWaitLabel(failure.retryAfterSeconds))
        is VaultNotReadyException -> ProvidersTexts.NOT_READY_SAVE
        is VaultInvalidKeyException -> ProvidersTexts.INVALID_KEY
        else -> ProvidersTexts.SAVE_FAILED
    }

/** A confirmação de remover uma chave; [of] é "da Anthropic". */
data class KeyRemoval(
    val provider: String,
    val of: String,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

/**
 * O cadastro de uma API personalizada aberto na página (ADR 0098), para adicionar ou editar. A chave só entra ao adicionar e, como a
 * de [KeyForm], vive só na memória.
 */
data class CustomApiForm(
    /** Nulo ao adicionar. */
    val id: String?,
    val draft: CustomApiDraft,
    val key: SecretDraft = SecretDraft(""),
    val problem: CustomApiProblem? = null,
    /** Por que a API não salvou. */
    val failure: String? = null,
    val saving: Boolean = false,
) {
    val creating: Boolean get() = id == null
}

/** A confirmação de remover uma API personalizada. */
data class CustomApiRemoval(
    val id: String,
    val name: String,
    val busy: Boolean = false,
    val failed: Boolean = false,
)

/** Onde o foco volta quando o formulário ou a confirmação de uma API fecha. */
sealed interface CustomApiFocus {
    data object Add : CustomApiFocus

    data class Edit(
        val id: String,
    ) : CustomApiFocus

    data class Remove(
        val id: String,
    ) : CustomApiFocus
}

@Immutable
data class ProvidersUiState(
    val phase: ProvidersPhase = ProvidersPhase.Loading,
    /** O catálogo de modelos, com as ferramentas dos agentes no fim: as duas listas têm chave no mesmo vault. */
    val catalog: ProvidersCatalog? = null,
    /** As opções do seletor: dizem se o Claude Code do computador que roda o app está ligado. */
    val selector: ModelSelectorState = ModelSelectorState(),
    /** A primeira leitura das opções já voltou, com ou sem elas. */
    val optionsRead: Boolean = false,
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
    val modelRemoval: ModelRemoval? = null,
    /** O modelo (`computador|modelo`) cujo botão de excluir recebe o foco: a confirmação foi cancelada. */
    val discardFocus: String? = null,
    val ollama: OllamaSearch = OllamaSearch(),
    val query: String = "",
    val open: OpenRow? = null,
    /** Os formulários da linha aberta, por provedor: um por via de chave. */
    val forms: Map<String, KeyForm> = emptyMap(),
    /** O provedor da última chave enviada, até ela ser aceita. */
    val sent: String? = null,
    val removal: KeyRemoval? = null,
    /** O que o leitor de tela anuncia. */
    val announcement: String = "",
    val refreshing: Boolean = false,
    /** A linha de serviço que deve receber o foco: a de onde a chave saiu. */
    val focusRow: String? = null,
    val apiForm: CustomApiForm? = null,
    val apiRemoval: CustomApiRemoval? = null,
    val apiFocus: CustomApiFocus? = null,
) {
    val loaded: Boolean get() = phase == ProvidersPhase.Ready && catalog != null && optionsRead

    val providers: List<Provider> get() = catalog?.providers.orEmpty()

    /** Os computadores lidos; vazio enquanto lê ou quando não deu para ler. */
    val computers: List<Machine> get() = (machines as? MachinesState.Ready)?.machines.orEmpty()

    /** O catálogo do app do computador, lido junto da lista; vazio enquanto lê ou quando não deu para ler. */
    val computerCatalog: List<CatalogModel> get() = (machines as? MachinesState.Ready)?.catalog.orEmpty()

    /** O Claude Code do computador que roda o app está ligado, e conta na linha da Anthropic. */
    val onHost: Boolean get() = claudeOnHost(selector.options?.companies.orEmpty())

    /** Enquanto um modelo baixa ou um pedido espera o computador, o estado muda mais depressa e a página relê mais vezes. */
    val computersBusy: Boolean
        get() = computers.any { machine -> machine.models.any { it.state == ModelState.Downloading || it.request != null } }

    /** O que a linha "Modelos no computador" lista: os modelos de cada computador ou, sem nenhum relatado, os sugeridos. */
    val listedComputers: List<ComputerGroup> by lazy { listedGroups(computerGroups(computers, now), computerCatalog) }

    /** Há um computador ligado que roda modelos; sem ele a linha explica onde instalar o programa. */
    val computerOnline: Boolean get() = computers.any { it.online && it.models.isNotEmpty() }

    /** Os computadores em que dá para baixar um modelo do Ollama. */
    val targets: List<ComputerGroup> by lazy { downloadTargets(listedComputers) }

    /** Onde o download de um modelo do Ollama vai: o computador que a pessoa escolheu ou, sem escolha, o primeiro. */
    val ollamaTarget: ComputerGroup? get() = targets.firstOrNull { it.machineId == ollama.target } ?: targets.firstOrNull()

    val services: List<Service> by lazy {
        serviceList(
            providers,
            (servicesWithLocalProgram(computers) + listOfNotNull("anthropic".takeIf { onHost })).distinct(),
            ComputerModelsInput(listedComputers, computers.size),
        )
    }

    /** O programa local deste serviço em cada computador da pessoa que o conhece. */
    fun localWaysOf(service: Service): List<LocalWay> = SERVICE_PROGRAM[service.id]?.let { localWays(it, computers) }.orEmpty()

    /** Em "Ligados"? A linha aberta não muda de seção enquanto a chave dela confere. */
    fun sectionOf(service: Service): Boolean {
        val row = open?.takeIf { it.id == service.id } ?: return service.connected
        return if (sent != null || pendingCheck(service.providers)) row.connected else service.connected
    }

    val linked: List<Service> get() = services.filter { sectionOf(it) }

    private val free: List<Service> get() = services.filter { !sectionOf(it) }

    /** "Para ligar": os modelos do computador abrem a seção, por serem os únicos sem chave nem conta; depois, todos os serviços. */
    val toConnect: List<Service> get() = free.filter { it.computer != null } + free.filter { it.computer == null && !it.tool && !it.custom }

    /** As APIs personalizadas que ainda não ligaram; as ligadas ficam em "Ligados". */
    val customApis: List<Service> get() = free.filter { it.custom }

    /** "Ferramentas dos agentes": as que pedem uma chave da pessoa e não dão modelo. */
    val tools: List<Service> get() = free.filter { it.tool }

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
}
