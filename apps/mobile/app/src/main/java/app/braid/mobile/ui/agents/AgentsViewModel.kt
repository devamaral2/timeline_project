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
import app.braid.mobile.domain.chat.allowedCompanies
import app.braid.mobile.domain.chat.providerName
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.DefaultChoice
import app.braid.mobile.domain.providers.DefaultModel
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersRepository
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.currentModel
import app.braid.mobile.domain.providers.modelName
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.isCustomProviderId
import app.braid.mobile.ui.picker.EmbeddedPick
import app.braid.mobile.ui.picker.embeddedPick
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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
    /** Os serviços do catálogo: dão o nome do modelo padrão. */
    val providers: List<Provider> = emptyList(),
    /** O modelo padrão da pessoa; `null` enquanto não foi lido (o cartão não aparece, o resto da tela segue). */
    val chosen: DefaultModel? = null,
    /** O saldo do uso grátis; `null` quando não deu para ler. */
    val free: FreeUsage? = null,
    /** O seletor do modelo padrão aberto. */
    val defaultPick: EmbeddedPick? = null,
    val savingModel: Boolean = false,
    val modelFailed: Boolean = false,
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

    /** "Trocar" só existe quando há modelo para escolher. */
    val pickable: Boolean
        get() = picker?.let { allowedCompanies(it.options.companies, PickerTargetKind.Default).isNotEmpty() } ?: false

    /** O modelo padrão é de um provedor que a pessoa acrescentou: a chave dele se salva em "Conexões". */
    val ownProvider: Boolean
        get() = chosen?.choice?.provider?.let(::isCustomProviderId) ?: false

    /** O cartão do modelo padrão, ou o aviso no lugar dele. */
    val card: CurrentModel?
        get() {
            val current = chosen ?: return null
            return currentModel(current, providers, free, picker?.options?.companies.orEmpty())
                ?: CurrentModel.Model(ProvidersTexts.NO_MODEL, ProvidersTexts.NO_MODEL_DETAIL).takeIf { pickable }
        }

    /** "Restam N de M mensagens grátis", só com o limite ainda aberto. */
    val freeLeft: String?
        get() = (free as? FreeUsage.Limited)?.takeIf { it.remaining > 0 }?.let { ProvidersTexts.freeLeft(it.remaining, it.limit) }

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
        private val providers: ProvidersRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(AgentsUiState())
        val state: StateFlow<AgentsUiState> = mutableState.asStateFlow()
        private var pickerJob: Job? = null
        private var defaultMemory = PickerMemory()
        private var left = false
        private var round = 0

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
            viewModelScope.launch { readDefault() }
        }

        fun retry() = store.load()

        /** A tela está à vista ou não: voltar a ela relê o que "Provedores" pode ter mudado (chaves, modelo padrão). */
        fun setVisible(value: Boolean) {
            if (!value) {
                left = true
            } else if (left) {
                left = false
                store.load()
                viewModelScope.launch { readDefault() }
                viewModelScope.launch { models.reload() }
            }
        }

        /** Lê o modelo padrão, o catálogo e o saldo; se a leitura falhar, o que já está na tela fica e o resto da tela segue. */
        private suspend fun readDefault() {
            val started = ++round
            try {
                val (catalog, chosen, free) =
                    coroutineScope {
                        val catalog = async { providers.catalog() }
                        val chosen = async { providers.defaultModel() }
                        val free = async { providers.freeUsage() }
                        Triple(catalog.await(), chosen.await(), free.await())
                    }
                if (started == round) mutableState.update { it.copy(providers = catalog.providers, chosen = chosen, free = free) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Sem a leitura o cartão não aparece, ou segue como estava.
            }
        }

        /** "Trocar": o seletor abre sobre o modelo padrão. */
        fun openDefaultPicker() {
            val current = mutableState.value
            if (!current.pickable || current.savingModel || current.defaultPick != null) return
            val companies =
                current.picker
                    ?.options
                    ?.companies
                    .orEmpty()
            val value = current.chosen?.choice?.let { ModelSelection(ModelProvider(it.provider), it.model, it.effort) }
            mutableState.update { it.copy(defaultPick = embeddedPick(value, companies, defaultMemory), notice = "") }
        }

        fun defaultPickChanged(
            asked: ModelSelection?,
            memory: PickerMemory,
        ) = mutableState.update { it.copy(defaultPick = it.defaultPick?.choose(asked, memory)) }

        /** Fechar sem escolher não muda nada. */
        fun closeDefaultPicker() {
            val pick = mutableState.value.defaultPick ?: return
            mutableState.update { it.copy(defaultPick = null) }
            if (!pick.changed) return
            val companies =
                mutableState.value.picker
                    ?.options
                    ?.companies
                    .orEmpty()
            val model = pick.model(companies) ?: return
            defaultMemory = pick.kept()
            changeModel(model)
        }

        private fun changeModel(model: ModelSelection) {
            mutableState.update { it.copy(savingModel = true, modelFailed = false, notice = "") }
            viewModelScope.launch {
                try {
                    val saved = providers.setDefaultModel(DefaultChoice(model.provider.code, model.model, model.effort))
                    round++
                    mutableState.update {
                        val companies =
                            it.picker
                                ?.options
                                ?.companies
                                .orEmpty()
                        val name = modelName(model.provider.code, model.model, it.providers, companies)
                        val service =
                            it.providers.firstOrNull { entry -> entry.id == model.provider.code }?.name
                                ?: providerName(it.picker?.options, model.provider)
                        it.copy(chosen = saved, notice = ProvidersTexts.modelSaved(name, service))
                    }
                    // Sem esperar a releitura: "Trocar" volta assim que o padrão foi gravado.
                    viewModelScope.launch {
                        readDefault()
                        models.reload()
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutableState.update { it.copy(modelFailed = true) }
                } finally {
                    mutableState.update { it.copy(savingModel = false) }
                }
            }
        }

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
