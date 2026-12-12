package app.braid.mobile.ui.tasks

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.execution.EXECUTION_REQUEST_LIMIT
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.executor.ViewModeRepository
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.filterByFacets
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.polling.SCHEDULED_IDLE_POLL_MS
import app.braid.mobile.domain.reminder.attempt
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AgentRequestRepository
import app.braid.mobile.domain.task.StaleRevisionException
import app.braid.mobile.domain.task.SubtaskTree
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskDrawer
import app.braid.mobile.domain.task.TaskDrawerKey
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskRepository
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.drawerOf
import app.braid.mobile.domain.task.drawersOf
import app.braid.mobile.domain.task.hasOpenAgentTask
import app.braid.mobile.domain.task.isAwaitingSchedule
import app.braid.mobile.domain.task.listedCards
import app.braid.mobile.domain.task.nestSubtasks
import app.braid.mobile.domain.task.oneRowPerSeries
import app.braid.mobile.domain.task.statusPatch
import app.braid.mobile.domain.task.taskFacetDefs
import app.braid.mobile.domain.task.withConversations
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject
import app.braid.mobile.domain.filters.toggleFacet as toggledFacet

/** Espera depois da última tecla antes de consultar a API pelo texto, como a aba de artefatos do web. */
const val TASK_SEARCH_DEBOUNCE_MS = 250L

const val STALE_TASK_LIST_NOTICE = "Esta tarefa mudou em outro lugar. Carregamos a lista atual; confira e tente de novo."
const val FAILED_TASK_LIST_NOTICE = "Não foi possível trocar o status. Tente novamente."
const val FAILED_SITUATION_NOTICE = "Não foi possível mudar a situação. Tente novamente."
const val FAILED_TASK_PULL_NOTICE = "Não foi possível atualizar as tarefas. Tente novamente."

/**
 * [cards] é a última lista lida com o texto buscado e o executor de agora, e `null` até a primeira chegar. As fichas da
 * gaveta de filtros ([selection]) estreitam essa lista no aparelho, sem nova leitura.
 */
data class TasksUiState(
    val cards: List<TaskCard>? = null,
    /** A leitura falhou: a tela mostra o erro com "Tentar de novo". */
    val failed: Boolean = false,
    /** As fichas escolhidas na gaveta de filtros, por faceta. */
    val selection: FacetSelection = emptyMap(),
    /** O que está escrito na busca; [query] é o texto já aplicado, depois da espera. */
    val typed: String = "",
    val query: String = "",
    /** As gavetas que o usuário virou: cada toque inverte o estado de partida da gaveta (aberta ou fechada). */
    val flipped: Set<TaskDrawerKey> = emptySet(),
    /** As tarefas com a gaveta de subtarefas fechada; as gavetas começam abertas, as aninhadas também. */
    val closedSubtasks: Set<String> = emptySet(),
    /** A tarefa de pessoa cujo glifo foi tocado: a folha de status está aberta para ela. */
    val statusPicker: TaskCard? = null,
    val notice: String? = null,
    val saving: Boolean = false,
    /** Quantas gravações de situação estão em curso: a mudança já está na tela e a API ainda não respondeu. */
    val situationSaves: Int = 0,
    /** O instante da última leitura: os textos calculados da linha ("Hoje", "há 12 min") saem dele. */
    val now: Instant,
    /** De quem são as tarefas lidas: vem da escolha do menu, que vale para as três seções. */
    val viewMode: ViewMode = ViewMode.Default,
    /** Um puxar para recarregar está em curso: o indicador gira; as leituras automáticas não acendem isto. */
    val refreshing: Boolean = false,
) {
    /** Há ficha escolhida na gaveta de filtros. */
    val facetsOn: Boolean get() = facetSelectionCount(selection) > 0

    /** Quantos filtros estão ativos: as fichas e o texto buscado; o ponto da aba e o "Limpar". */
    val activeFilters: Int get() = facetSelectionCount(selection) + (if (query.isNotEmpty()) 1 else 0)

    /**
     * Uma série vale uma linha só; o trabalho em andamento do agente sai antes (mora só na gaveta de execução). É a lista
     * antes das fichas: delas saem as fichas da gaveta e o "de 18" do título.
     */
    val listed: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) { listedCards(oneRowPerSeries(cards.orEmpty())) }

    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { taskFacetDefs(listed, now) }

    /** As fichas estreitam o que a leitura devolveu. A subtarefa que passa sem a principal vira linha. */
    val rows: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) { filterByFacets(listed, facetDefs, selection) }

    /** As fileiras da gaveta: as fichas de cada faceta, calculadas sobre [listed]. */
    val facetRows: List<FacetView> by lazy(LazyThreadSafetyMode.NONE) { facetViews(listed, facetDefs, selection) }

    /** A subtarefa cuja principal está nas linhas vai para a gaveta dela, e a cuja principal saiu continua linha. */
    val tree: SubtaskTree by lazy(LazyThreadSafetyMode.NONE) { nestSubtasks(rows) }

    /** As quatro gavetas são feitas das linhas: a subtarefa na gaveta da principal não entra nelas nem na contagem. */
    val drawers: List<TaskDrawer> by lazy(LazyThreadSafetyMode.NONE) { drawersOf(tree.roots) }

    /** As tarefas de Para agora: o número do topo e o do menu. */
    val toNowCount: Int get() = drawers.firstOrNull { it.key == TaskDrawerKey.Now }?.cards?.size ?: 0

    /** Nada na lista, mas o agente ainda trabalha: a tela não convida a criar a primeira tarefa. */
    val onlyAgentWork: Boolean get() = cards.orEmpty().any { drawerOf(it) == TaskDrawerKey.Execution }

    val savingSituation: Boolean get() = situationSaves > 0

    fun isExpanded(drawer: TaskDrawer): Boolean = drawer.collapsedByDefault == (drawer.key in flipped)

    fun isDrawerOpen(taskId: String): Boolean = taskId !in closedSubtasks
}

@HiltViewModel
class TasksViewModel
    @Inject
    constructor(
        private val tasks: TaskRepository,
        private val requests: AgentRequestRepository,
        private val modes: ViewModeRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(TasksUiState(now = clock.now()))
        val state: StateFlow<TasksUiState> = mutableState.asStateFlow()

        /** Só a resposta da leitura mais recente entra na tela: um filtro trocado no meio não deixa lista velha. */
        private var latestRequest = 0
        private var searchJob: Job? = null
        private val busyPolling = PollingLoop(viewModelScope)
        private val idlePolling = PollingLoop(viewModelScope, SCHEDULED_IDLE_POLL_MS)
        private var visible = false

        /** A última leitura boa da lista de pedidos: a que falha numa batida não apaga as conversas que a tela já mostra. */
        private var conversations: List<AgentRequest> = emptyList()

        init {
            // A escolha guardada chega antes da primeira leitura; trocá-la depois relê a lista com o novo executor.
            viewModelScope.launch {
                var first = true
                modes.mode.collect { mode ->
                    if (first || mode != mutableState.value.viewMode) {
                        mutableState.update { it.copy(viewMode = mode) }
                        launch { refresh(quiet = false) }
                    }
                    first = false
                }
            }
        }

        /** O texto da busca do menu: a consulta só sai 250 ms depois da última tecla. */
        fun search(text: String) {
            mutableState.update { it.copy(typed = text) }
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    delay(TASK_SEARCH_DEBOUNCE_MS)
                    changeQuery(text.trim())
                }
        }

        /** Marca ou desmarca uma ficha da gaveta de filtros. Estreita a lista no aparelho: não lê nada da rede. */
        fun toggleFacet(
            facetId: String,
            value: String,
        ) = mutableState.update { it.copy(selection = toggledFacet(it.selection, facetId, value)) }

        /** Limpa as fichas e a busca; o executor volta ao padrão pelo botão do menu, que é do shell. */
        fun clearFilters() {
            searchJob?.cancel()
            mutableState.update { it.copy(typed = "", selection = emptyMap()) }
            changeQuery("")
        }

        /** Só o texto vai à consulta: mudá-lo relê a lista. */
        private fun changeQuery(query: String) {
            if (mutableState.value.query == query) return
            mutableState.update { it.copy(query = query) }
            viewModelScope.launch { refresh(quiet = false) }
        }

        fun toggleDrawer(key: TaskDrawerKey) =
            mutableState.update { it.copy(flipped = if (key in it.flipped) it.flipped - key else it.flipped + key) }

        /** Abre ou fecha a gaveta de uma tarefa; fechar a principal guarda o que as filhas tinham escolhido. */
        fun toggleSubtasks(taskId: String) =
            mutableState.update {
                it.copy(closedSubtasks = if (taskId in it.closedSubtasks) it.closedSubtasks - taskId else it.closedSubtasks + taskId)
            }

        fun retry() {
            mutableState.update { it.copy(failed = false, cards = null) }
            viewModelScope.launch { refresh(quiet = false) }
        }

        /**
         * O puxar para recarregar: relê a lista com a busca de agora sem o esqueleto, e o indicador gira até a leitura
         * acabar. Falha mantém a lista e avisa. Não faz nada na primeira leitura nem com outro puxar em curso; no erro
         * da primeira leitura serve de "Tentar de novo".
         */
        fun pull() {
            val current = mutableState.value
            if (current.refreshing || (current.cards == null && !current.failed)) return
            mutableState.update { it.copy(refreshing = true) }
            viewModelScope.launch { refresh(quiet = true) }
        }

        /** O glifo de uma tarefa de pessoa, com qualquer status, abre a folha; o de agente não muda status. */
        fun openStatusPicker(card: TaskCard) {
            if (mutableState.value.saving || card.actor != TaskActor.Human) return
            mutableState.update { it.copy(statusPicker = card) }
        }

        fun dismissStatusPicker() = mutableState.update { it.copy(statusPicker = null) }

        /**
         * Grava o status com a revisão lida; a lista muda quando a releitura volta, sem atualização otimista. Revisão
         * velha relê a lista e avisa. Escolher o status que a tarefa já tem só fecha a folha.
         */
        fun chooseStatus(status: TaskStatus) {
            val card = mutableState.value.statusPicker ?: return
            mutableState.update { it.copy(statusPicker = null) }
            if (mutableState.value.saving || status == card.status) return
            mutableState.update { it.copy(saving = true, notice = null) }
            viewModelScope.launch {
                try {
                    tasks.changeStatus(card.id, statusPatch(card, status, clock.now()))
                    refresh(quiet = false)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (stale: StaleRevisionException) {
                    refresh(quiet = false)
                    mutableState.update { it.copy(notice = STALE_TASK_LIST_NOTICE) }
                } catch (failure: Exception) {
                    mutableState.update { it.copy(notice = FAILED_TASK_LIST_NOTICE) }
                } finally {
                    mutableState.update { it.copy(saving = false) }
                }
            }
        }

        /**
         * A situação do pedido de agente que terminou muda na hora, na lista, e é gravada pelo
         * `PUT`; se a gravação falha, volta ao que era e avisa. Vale a última gravação, sem revisão: não há conflito a
         * tratar. Só uma tarefa de agente que já tem situação a muda, e escolher a que ela tem não grava nada.
         */
        fun chooseSituation(
            card: TaskCard,
            situation: TaskSituation,
        ) {
            val before = card.situation ?: return
            if (card.actor != TaskActor.Agent || situation == TaskSituation.Unknown || situation == before) return
            mutableState.update { it.copy(notice = null, situationSaves = it.situationSaves + 1) }
            showSituation(card.id, situation)
            viewModelScope.launch {
                try {
                    // A conversa não é tarefa: a situação dela se grava pela escolha da conversa, como no chat e no resumo.
                    if (card.kind == TaskKind.Chat) requests.setReviewChoice(card.id, situation) else tasks.setSituation(card.id, situation)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // Só desfaz se a linha ainda mostra a escolha que falhou: uma escolha mais nova não é apagada por esta.
                    showSituation(card.id, before, onlyIf = situation)
                    mutableState.update { it.copy(notice = FAILED_SITUATION_NOTICE) }
                } finally {
                    mutableState.update { it.copy(situationSaves = it.situationSaves - 1) }
                }
            }
        }

        private fun showSituation(
            taskId: String,
            situation: TaskSituation,
            onlyIf: TaskSituation? = null,
        ) {
            fun apply(list: List<TaskCard>?) =
                list?.map { if (it.id == taskId && (onlyIf == null || it.situation == onlyIf)) it.copy(situation = situation) else it }
            mutableState.update { it.copy(cards = apply(it.cards)) }
        }

        /** A tela está à vista (resumida) ou não: a releitura das tarefas de agente só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        /** Ao voltar à lista ela pode ter mudado (o agente, outro aparelho, a Agenda): relê sem trocar a tela pelo esqueleto. */
        fun onResume() {
            if (mutableState.value.cards != null) viewModelScope.launch { refresh(quiet = true) }
        }

        /**
         * Com tarefa de agente em aberto na lista, relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS], sem o esqueleto e sem avisar de falha.
         * Só aguardando o horário de uma tarefa agendada, relê a cada [SCHEDULED_IDLE_POLL_MS], para notar o começo.
         * Para quando não sobra nenhuma das duas ou a tela sai de vista.
         */
        private fun syncPolling() {
            fun cards() = mutableState.value.cards.orEmpty()
            busyPolling.sync(active = { visible && hasOpenAgentTask(cards()) }) { refresh(quiet = true) }
            idlePolling.sync(active = { visible && !hasOpenAgentTask(cards()) && cards().any(::isAwaitingSchedule) }) {
                refresh(quiet = true)
            }
        }

        /**
         * Relê a lista com o texto buscado e o executor de agora. Falha vira o erro com "Tentar de novo"; uma releitura
         * silenciosa que falha mantém a lista que já está na tela (só o [pull] avisa). A leitura mais recente encerra o
         * puxar em curso, mesmo que ele tenha sido trocada por outra no meio do caminho.
         */
        private suspend fun refresh(quiet: Boolean) {
            val request = ++latestRequest
            val current = mutableState.value
            try {
                val list =
                    coroutineScope {
                        // As conversas não são tarefa: vêm da lista de pedidos, que não falha a tela (só some a leitura nova).
                        val fromRequests =
                            if (current.viewMode.actor == TaskActor.Human) {
                                null
                            } else {
                                async { attempt { requests.list(EXECUTION_REQUEST_LIMIT) } }
                            }
                        val tracked = tasks.tracked(current.query, current.viewMode.actor)
                        fromRequests?.await()?.let { conversations = it }
                        if (fromRequests == null) tracked else withConversations(tracked, conversations, current.query)
                    }
                if (request != latestRequest) return
                mutableState.update {
                    it.copy(
                        cards = list,
                        failed = false,
                        refreshing = false,
                        notice = it.notice.takeUnless { notice -> notice == FAILED_TASK_PULL_NOTICE },
                        now = clock.now(),
                    )
                }
                syncPolling()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if (request == latestRequest) {
                    mutableState.update {
                        when {
                            !quiet -> it.copy(failed = true, refreshing = false)
                            // Um puxar que falha deixa a lista e avisa; no erro da primeira leitura o erro já está na tela.
                            it.refreshing && !it.failed -> it.copy(refreshing = false, notice = FAILED_TASK_PULL_NOTICE)
                            else -> it.copy(refreshing = false)
                        }
                    }
                }
            }
        }
    }
