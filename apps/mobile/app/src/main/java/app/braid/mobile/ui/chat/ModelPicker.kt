package app.braid.mobile.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgentsState
import app.braid.mobile.domain.agents.ROUTER_TARGET
import app.braid.mobile.domain.agents.pickerKind
import app.braid.mobile.domain.agents.targetModel
import app.braid.mobile.domain.chat.ModelPicker
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.findChoice
import app.braid.mobile.domain.chat.isRestricted
import app.braid.mobile.domain.chat.storedView
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.ui.agents.AgentFormHost
import app.braid.mobile.ui.agents.AgentFormResult
import app.braid.mobile.ui.agents.AgentFormViewModel
import app.braid.mobile.ui.picker.AgentMenuEdit
import app.braid.mobile.ui.picker.AgentMenuItem
import app.braid.mobile.ui.picker.AgentMenuModel
import app.braid.mobile.ui.picker.AgentsStatus
import app.braid.mobile.ui.picker.ModelPickerSheet
import app.braid.mobile.ui.picker.SheetTarget
import kotlinx.coroutines.flow.StateFlow

// A escolha do modelo (spec #509): o seletor (`ui/picker`) por cima da tela. O campo não mostra o modelo: o chat e a barra de
// edição dos detalhes pedem a folha quando se envia `/model` (`isModelCommand`), e quem os monta guarda o pedido: pedida antes
// de a lista chegar, ela abre quando a lista chega, a não ser que a pessoa volte a escrever.

/** O menu dos agentes: o que ler, o que está lido e a escolha num agente ou no Roteador. */
class AgentActions(
    val state: StateFlow<PersonAgentsState>,
    val onLoad: () -> Unit,
    val onChoose: (String, ModelSelection?, PickerMemory, List<ModelCompany>) -> Unit,
)

/** Os pedidos da folha: cada troca vale já, em todas as telas. */
class ModelActions(
    /** A escolha da conversa. */
    val onChoose: (Picked) -> Unit = {},
    /** A estrela de uma linha: guarda ou tira o favorito, sem escolher o modelo. */
    val onFavorite: (String) -> Unit = {},
    /** Os agentes no menu; sem eles o botão do alvo não abre nada (a edição de um item). */
    val agents: AgentActions? = null,
    /**
     * O toque num modelo de um computador ligado (ADR 0093): só a conversa o escolhe. Sem ele (a barra de edição dos detalhes) o
     * grupo "No seu computador" só se lê, com a explicação.
     */
    val onPickComputer: ((LocalModelChoice) -> Unit)? = null,
    /** Lê as opções de novo, para a folha pedida antes de a lista chegar. */
    val onLoad: () -> Unit = {},
    /** O "+" da faixa de provedores: abre Provedores. */
    val onAddProvider: (() -> Unit)? = null,
)

private const val CONVERSATION_TARGET = "conversation"

private val Conversation =
    SheetTarget(CONVERSATION_TARGET, PickerTarget(PickerTargetKind.Conversation, PickerTexts.CONVERSATION, "conversation"))
private val Router = SheetTarget(ROUTER_TARGET, PickerTarget(PickerTargetKind.Router, PickerTexts.ROUTER, "router"))

private fun PersonAgent.sheetTarget() = SheetTarget(id, PickerTarget(kind.pickerKind, name, icon, origin))

/** A folha da escolha, montada só enquanto está aberta: cada abertura começa na Conversa e com a busca vazia. */
@Composable
internal fun ModelSheet(
    picker: ModelPicker,
    open: Boolean,
    actions: ModelActions,
    /** O modelo do computador que a conversa usa agora (ADR 0093); nulo quando o da lista é o escolhido. */
    local: LocalModelChoice? = null,
    onClose: () -> Unit,
) {
    if (!open) return
    val agentActions = actions.agents
    var role by rememberSaveable { mutableStateOf(CONVERSATION_TARGET) }
    val agents = agentActions?.state?.collectAsStateWithLifecycle()?.value
    LaunchedEffect(Unit) { agentActions?.onLoad?.invoke() }
    // A ficha aberta pelo menu, por cima do seletor; só quem tem agentes a usa.
    val form: AgentFormViewModel? = if (agentActions == null) null else hiltViewModel()
    val data = agents?.data
    val companies = picker.options.companies
    val agent = data?.agents?.firstOrNull { it.id == role }
    val target =
        when {
            role == ROUTER_TARGET && data != null -> Router
            agent != null -> agent.sheetTarget()
            else -> Conversation
        }
    val stored = if (target == Conversation) null else data?.targetModel(target.key)
    // Com um modelo do computador na conversa, o da lista deixa de levar a marca de escolhido: só um é o da conversa.
    val view =
        if (target == Conversation) {
            (picker.selection.takeIf { local == null }) to picker.memory
        } else {
            val seen = storedView(stored, companies, agents?.memory?.get(target.key) ?: PickerMemory())
            seen.asked to seen.memory
        }

    fun item(
        entry: SheetTarget,
        whenToUse: String,
        asked: ModelSelection?,
    ): AgentMenuItem {
        val choice = asked?.let { findChoice(companies, it) }
        val without = if (entry.target.kind.isRestricted) PickerTexts.APP_MODEL else PickerTexts.FOLLOW_CONVERSATION
        return AgentMenuItem(
            entry.key,
            entry.target.name,
            whenToUse,
            entry.target.icon,
            choice?.company?.id,
            if (asked == null) without else choice?.model?.name ?: asked.model,
        )
    }

    fun members(vararg kinds: PersonAgentKind) =
        data
            ?.agents
            ?.filter { it.kind in kinds }
            ?.map { item(it.sheetTarget(), it.whenToUse, it.model) }
            .orEmpty()

    val menu =
        agentActions?.let {
            AgentMenuModel(
                groups =
                    listOf(
                        listOf(item(Conversation, PickerTexts.CONVERSATION_WHEN, picker.effective)),
                        if (data == null) {
                            emptyList()
                        } else {
                            listOf(item(Router, PickerTexts.ROUTER_WHEN, data.routerModel)) + members(PersonAgentKind.Receiver)
                        },
                        members(PersonAgentKind.Checker, PersonAgentKind.Helper),
                    ),
                status =
                    when {
                        data != null -> AgentsStatus.Ready
                        agents?.failed == true -> AgentsStatus.Failed
                        else -> AgentsStatus.Loading
                    },
                onRetry = it.onLoad,
                onSelect = { key -> role = key },
                onCreate = { form?.openNew(withModel = false) },
                edit = agent?.let { current -> AgentMenuEdit(current.name) { form?.openEdit(current, withModel = false) } },
            )
        }

    ModelPickerSheet(
        target = target,
        options = picker.options,
        privateProviders = data?.privateProviders.orEmpty(),
        asked = view.first,
        memory = view.second,
        conversation = picker.effective,
        favorites = picker.favorites,
        error = PickerTexts.SAVE_FAILED.takeIf { agents?.unsaved?.contains(target.key) == true },
        menu = menu,
        // Só a Conversa escolhe um modelo do computador; o Roteador e os agentes só os veem.
        computerChosen = local.takeIf { target == Conversation },
        onPickComputer =
            actions.onPickComputer?.takeIf { target == Conversation }?.let { pick ->
                { row -> pick(LocalModelChoice(row.machineId, row.modelId, row.name)) }
            },
        onChange = { asked, memory ->
            if (target == Conversation) {
                if (asked != null) actions.onChoose(Picked(asked, memory))
            } else {
                agentActions?.onChoose?.invoke(target.key, asked, memory, companies)
            }
        },
        onToggleFavorite = actions.onFavorite,
        onAddProvider = actions.onAddProvider,
        onClose = onClose,
    )
    if (form != null) {
        AgentFormHost(form) { result ->
            when (result) {
                is AgentFormResult.Saved -> if (result.created) role = result.agent.id
                is AgentFormResult.Removed -> role = CONVERSATION_TARGET
            }
        }
    }
}
