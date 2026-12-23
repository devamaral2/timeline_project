package app.braid.mobile.ui.agents

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.ModelSummary
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgents
import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.agents.ROUTER_TARGET
import app.braid.mobile.domain.agents.modelSummary
import app.braid.mobile.domain.agents.pickerKind
import app.braid.mobile.domain.chat.ModelPicker
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.ui.picker.EmbeddedPick
import app.braid.mobile.ui.picker.embeddedPick
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A linha que acabou de ser criada ou salva: ela chega de cima e redesenha o ícone. [turn] repete a animação. */
data class Arrival(
    val key: String,
    val turn: Int,
)

data class AgentsUiState(
    val data: PersonAgents? = null,
    val failed: Boolean = false,
    /** As opções do seletor, que dão o nome e o logo dos modelos. */
    val picker: ModelPicker? = null,
    /** A última escolha do Roteador não gravou. */
    val routerUnsaved: Boolean = false,
    /** O seletor do Roteador não teve o que mostrar. */
    val modelsOff: Boolean = false,
    /** O seletor do Roteador aberto. */
    val routerPick: EmbeddedPick? = null,
    /** O que se anuncia depois de criar, salvar ou remover. */
    val notice: String = "",
    val arrival: Arrival? = null,
    /** A linha que deve receber o foco, até a tela o dar. */
    val focusRow: String? = null,
) {
    val routerError: String?
        get() =
            when {
                routerUnsaved -> PickerTexts.SAVE_FAILED
                modelsOff -> AgentTexts.MODELS_UNAVAILABLE
                else -> null
            }

    fun modelOf(agent: PersonAgent): ModelSummary = modelSummary(agent.kind.pickerKind, agent.model, picker?.options?.companies.orEmpty())

    val routerModel: ModelSummary
        get() = modelSummary(PickerTargetKind.Router, data?.routerModel, picker?.options?.companies.orEmpty())

    fun rowLabel(agent: PersonAgent): String = AgentTexts.rowLabel(agent.name, agent.whenToUse, modelOf(agent).name, AgentTexts.EDIT)

    fun routerLabel(): String =
        AgentTexts.rowLabel(PickerTexts.ROUTER, PickerTexts.ROUTER_WHEN, routerModel.name, AgentTexts.CHANGE_ROW_MODEL)
}

/** A tela "Agentes" (spec #509). O Roteador abre o seletor, que vale ao fechar; os demais abrem a ficha. */
@HiltViewModel
class AgentsViewModel
    @Inject
    constructor(
        private val store: PersonAgentsStore,
        private val models: ModelSelector,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(AgentsUiState())
        val state: StateFlow<AgentsUiState> = mutableState.asStateFlow()
        private var pickerJob: Job? = null

        init {
            store.load()
            viewModelScope.launch {
                store.state.collect { agents ->
                    mutableState.update {
                        it.copy(data = agents.data, failed = agents.failed, routerUnsaved = ROUTER_TARGET in agents.unsaved)
                    }
                }
            }
            viewModelScope.launch { models.state.collect { model -> mutableState.update { it.copy(picker = model.picker) } } }
            viewModelScope.launch { models.load() }
        }

        fun retry() = store.load()

        fun openRouterPicker() {
            val data = mutableState.value.data ?: return
            if (pickerJob?.isActive == true) return
            mutableState.update { it.copy(notice = "", modelsOff = false) }
            pickerJob =
                viewModelScope.launch {
                    if (models.state.value.picker == null) models.load()
                    val companies =
                        models.state.value.picker
                            ?.options
                            ?.companies
                    mutableState.update {
                        if (companies == null) {
                            it.copy(modelsOff = true)
                        } else {
                            val memory = store.state.value.memory[ROUTER_TARGET] ?: PickerMemory()
                            it.copy(routerPick = embeddedPick(data.routerModel, companies, memory))
                        }
                    }
                }
        }

        fun routerPickChanged(
            asked: ModelSelection?,
            memory: PickerMemory,
        ) = mutableState.update { it.copy(routerPick = it.routerPick?.choose(asked, memory)) }

        fun closeRouterPicker() {
            val pick = mutableState.value.routerPick ?: return
            mutableState.update { it.copy(routerPick = null) }
            if (pick.changed) {
                store.choose(
                    ROUTER_TARGET,
                    pick.asked,
                    pick.memory,
                    models.state.value.picker
                        ?.options
                        ?.companies
                        .orEmpty(),
                )
            }
        }

        /** O favorito vale no seletor inteiro. */
        fun toggleFavorite(modelId: String) {
            viewModelScope.launch { models.toggleFavorite(modelId) }
        }

        fun clearNotice() = mutableState.update { it.copy(notice = "") }

        /** O que a ficha fez: avisa e leva o foco à linha salva ou, removida, ao Roteador. */
        fun onFormResult(result: AgentFormResult) =
            mutableState.update {
                when (result) {
                    is AgentFormResult.Saved ->
                        it.copy(
                            notice = (if (result.created) AgentTexts::created else AgentTexts::saved)(result.agent.name),
                            arrival = Arrival(result.agent.id, (it.arrival?.turn ?: 0) + 1),
                            focusRow = result.agent.id,
                        )
                    is AgentFormResult.Removed ->
                        it.copy(notice = AgentTexts.removed(result.agent.name), focusRow = ROUTER_TARGET)
                }
            }

        fun focused() = mutableState.update { it.copy(focusRow = null) }
    }
