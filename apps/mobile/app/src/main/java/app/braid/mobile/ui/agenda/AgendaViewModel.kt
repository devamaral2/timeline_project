package app.braid.mobile.ui.agenda

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agenda.AgendaRow
import app.braid.mobile.domain.agenda.FreeTimeRepository
import app.braid.mobile.domain.agenda.agendaRowsOf
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.executor.ViewModeRepository
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.passesFacets
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.task.AGENDA_HIDDEN_KINDS
import app.braid.mobile.domain.task.StaleRevisionException
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskRepository
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.agendaTasksByDay
import app.braid.mobile.domain.task.hasOpenAgentTask
import app.braid.mobile.domain.task.nameMatchesSearch
import app.braid.mobile.domain.task.statusPatch
import app.braid.mobile.domain.task.taskFacetDefs
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.dayKeyRange
import app.braid.mobile.domain.timeline.shiftDayKey
import app.braid.mobile.domain.timeline.weekOf
import app.braid.mobile.domain.timeline.zonedDayEnd
import app.braid.mobile.domain.timeline.zonedDayStart
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject
import app.braid.mobile.domain.filters.toggleFacet as toggledFacet

/** Onde está a leitura da semana do dia escolhido. */
enum class AgendaLoad {
    /** A semana do dia escolhido ainda não chegou: os dias sem dados mostram o esqueleto. */
    Loading,
    Idle,

    /** A leitura falhou: os dias sem dados mostram o erro com "Tentar de novo". */
    Failed,
}

/** Como a Agenda se organiza: um dia de cada vez, com a faixa da semana, ou uma lista contínua que rola pelo tempo. */
enum class AgendaMode {
    Day,
    Sequence,
}

/** A borda da lista contínua que a rolagem alcançou. */
enum class AgendaEdge {
    Previous,
    Next,
}

/** Dias que a lista contínua traz a cada vez que a rolagem chega a uma borda. */
const val SEQUENCE_STEP_DAYS = 7

/** Teto de dias para cada lado, para a lista não crescer sem fim. */
const val SEQUENCE_MAX_DAYS = 364

/**
 * [tasksByDay] tem uma chave para cada dia de toda semana já lida, vazia quando o
 * dia não tem tarefa: é a chave que diz que o dia chegou. Cada dia guarda os
 * cartões que a agenda mostra, na ordem do início.
 */
data class AgendaUiState(
    val todayKey: String,
    val selectedDay: String,
    val tasksByDay: Map<String, List<TaskCard>> = emptyMap(),
    val load: AgendaLoad = AgendaLoad.Loading,
    /** O instante da última leitura: os textos calculados da linha ("Hoje", "há 12 min") saem dele. */
    val now: Instant,
    /** A tarefa de pessoa cujo glifo foi tocado: a folha de status está aberta para ela. */
    val statusPicker: TaskCard? = null,
    /** O aviso da última troca de status que não gravou; some quando a próxima começa. */
    val notice: String? = null,
    /** De quem são as tarefas lidas: vem da escolha do menu, que vale para as três seções. */
    val viewMode: ViewMode = ViewMode.Default,
    /** O texto da busca do menu: filtra pelo nome as tarefas já lidas, sem nova leitura; as fichas ([selection]) também. */
    val search: String = "",
    /** As fichas escolhidas na gaveta de filtros, por faceta. */
    val selection: FacetSelection = emptyMap(),
    /** "Por dia" (padrão a cada abertura) ou "Em sequência". */
    val mode: AgendaMode = AgendaMode.Day,
    /** O dia em que a janela da lista contínua se ancora; a rolagem muda o [selectedDay], não ele. */
    val anchorDay: String = selectedDay,
    /** Quantos dias a lista contínua leu antes do [anchorDay] e depois dele. */
    val before: Int = 0,
    val after: Int = 0,
    /** O interruptor "Tempo livre" da engrenagem: guardado no aparelho, desligado por padrão. */
    val showFreeTime: Boolean = false,
    /** Um puxar para recarregar está em curso: o indicador gira; as leituras automáticas não acendem isto. */
    val refreshing: Boolean = false,
) {
    /** Os dias que a leitura atual cobre: a semana do dia escolhido, ou a janela ancorada da lista contínua. */
    val windowDays: List<String>
        get() =
            when (mode) {
                AgendaMode.Day -> weekOf(selectedDay)
                AgendaMode.Sequence -> dayKeyRange(shiftDayKey(anchorDay, -before), before + after + 1)
            }

    /** Há texto na busca. */
    val searching: Boolean get() = search.isNotBlank()

    /** Há ficha escolhida na gaveta de filtros. */
    val facetsOn: Boolean get() = facetSelectionCount(selection) > 0

    /** Busca ou ficha: o tempo livre sai da agenda enquanto se filtra. */
    val narrowed: Boolean get() = searching || facetsOn

    /** As tarefas já lidas (a janela em volta do dia à vista); a que cai em mais de um dia conta uma vez. */
    private val loadedCards: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) {
        val cards = LinkedHashMap<String, TaskCard>()
        for (dayCards in tasksByDay.values) for (card in dayCards) cards.putIfAbsent(card.id, card)
        cards.values.toList()
    }

    /** As mesmas fileiras da lista de Tarefas; a conversa com a IA só entra na agenda com a ficha dela marcada. */
    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { taskFacetDefs(loadedCards, now, AGENDA_HIDDEN_KINDS) }

    /** As fileiras da gaveta, calculadas sobre as tarefas já lidas. */
    val facetRows: List<FacetView> by lazy(LazyThreadSafetyMode.NONE) { facetViews(loadedCards, facetDefs, selection) }

    /**
     * As tarefas do dia que a busca e as fichas deixam ver, juntas; `null` enquanto o dia não chegou. Um dia sem
     * resultado fica visível, vazio.
     */
    fun shownOn(dayKey: String): List<TaskCard>? =
        tasksByDay[dayKey]?.filter { nameMatchesSearch(it.name, search) && passesFacets(it, facetDefs, selection) }

    /** As linhas do dia, com o tempo livre entre as tarefas de pessoa; sem ele quando desligado ou enquanto se filtra. */
    fun rowsOn(dayKey: String): List<AgendaRow>? = shownOn(dayKey)?.let { agendaRowsOf(it, dayKey, showFreeTime && !narrowed) }
}

const val STALE_STATUS_NOTICE = "Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo."
const val FAILED_STATUS_NOTICE = "Não foi possível trocar o status. Tente novamente."

@HiltViewModel
class AgendaViewModel
    @Inject
    constructor(
        private val tasks: TaskRepository,
        private val modes: ViewModeRepository,
        private val freeTime: FreeTimeRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState =
            MutableStateFlow(clock.now().let { AgendaUiState(todayKey = dayKeyOf(it), selectedDay = dayKeyOf(it), now = it) })
        val state: StateFlow<AgendaUiState> = mutableState.asStateFlow()

        private var loadJob: Job? = null
        private var loadingWeek: String? = null
        private var freeTimeChosen = false
        private var generation = 0
        private var visible = false
        private val polling = PollingLoop(viewModelScope)

        init {
            // A escolha guardada chega antes da primeira leitura; trocá-la depois relê a semana com o novo executor.
            viewModelScope.launch {
                var first = true
                modes.mode.collect { mode ->
                    if (first || mode != mutableState.value.viewMode) {
                        mutableState.update { it.copy(viewMode = mode, tasksByDay = if (first) it.tasksByDay else emptyMap()) }
                        load(silent = false)
                    }
                    first = false
                }
            }
            // O que foi guardado chega uma vez; depois só esta tela muda o interruptor.
            viewModelScope.launch {
                val stored = freeTime.enabled.first()
                if (!freeTimeChosen) mutableState.update { it.copy(showFreeTime = stored) }
            }
        }

        /** A engrenagem: "Por dia" ou "Em sequência". Trocar relê a janela do dia escolhido, que passa a ser a âncora. */
        fun setMode(mode: AgendaMode) {
            val current = mutableState.value
            if (mode == current.mode) return
            mutableState.update {
                it.copy(
                    mode = mode,
                    anchorDay = it.selectedDay,
                    before = 0,
                    after =
                        if (mode ==
                            AgendaMode.Sequence
                        ) {
                            SEQUENCE_STEP_DAYS
                        } else {
                            0
                        },
                )
            }
            load(silent = false)
            syncPolling()
        }

        /** O interruptor "Tempo livre": vale na hora e fica guardado. */
        fun setFreeTime(enabled: Boolean) {
            freeTimeChosen = true
            mutableState.update { it.copy(showFreeTime = enabled) }
            viewModelScope.launch { freeTime.select(enabled) }
        }

        /**
         * A rolagem da lista contínua chegou a uma borda: traz mais [SEQUENCE_STEP_DAYS] dias daquele lado, até
         * [SEQUENCE_MAX_DAYS], relendo a janela maior inteira. Ignora enquanto uma leitura chega.
         */
        fun extend(edge: AgendaEdge) {
            val current = mutableState.value
            if (current.mode != AgendaMode.Sequence || current.load == AgendaLoad.Loading) return
            val before = if (edge == AgendaEdge.Previous) minOf(current.before + SEQUENCE_STEP_DAYS, SEQUENCE_MAX_DAYS) else current.before
            val after = if (edge == AgendaEdge.Next) minOf(current.after + SEQUENCE_STEP_DAYS, SEQUENCE_MAX_DAYS) else current.after
            if (before == current.before && after == current.after) return
            mutableState.update { it.copy(before = before, after = after) }
            load(silent = false)
        }

        /** O dia que está sendo lido na lista contínua: o mês e a seleção o acompanham, sem nova leitura. */
        fun showVisibleDay(dayKey: String) {
            if (mutableState.value.mode != AgendaMode.Sequence) return
            mutableState.update { if (it.selectedDay == dayKey) it else it.copy(selectedDay = dayKey) }
        }

        /** O texto da busca do menu. */
        fun search(text: String) = mutableState.update { it.copy(search = text) }

        /** Marca ou desmarca uma ficha da gaveta de filtros. Estreita as tarefas já lidas: não lê nada da rede. */
        fun toggleFacet(
            facetId: String,
            value: String,
        ) = mutableState.update { it.copy(selection = toggledFacet(it.selection, facetId, value)) }

        /** Limpa a busca e as fichas; o executor volta ao padrão pelo botão do menu, que é do shell. */
        fun clearFilters() = mutableState.update { it.copy(search = "", selection = emptyMap()) }

        /** Escolhe o dia (faixa da semana, mês, "Hoje" ou swipe); um dia de semana ainda não lida a lê. */
        fun selectDay(dayKey: String) {
            val current = mutableState.value
            if (current.mode == AgendaMode.Sequence) {
                // Na lista contínua escolher um dia recomeça a janela nele, mesmo que a rolagem já o mostre.
                mutableState.update { it.copy(selectedDay = dayKey, anchorDay = dayKey, before = 0, after = SEQUENCE_STEP_DAYS) }
                if (mutableState.value.windowDays != current.windowDays) load(silent = false)
                syncPolling()
                return
            }
            if (dayKey == current.selectedDay) return
            mutableState.update { it.copy(selectedDay = dayKey) }
            if (dayKey !in current.tasksByDay && loadingWeek != weekOf(dayKey).first()) load(silent = false)
            syncPolling()
        }

        /** O glifo de qualquer tarefa de pessoa abre a folha de status, com ou sem status; a de agente não muda status. */
        fun openStatusPicker(card: TaskCard) {
            if (card.actor != TaskActor.Human) return
            mutableState.update { it.copy(statusPicker = card) }
        }

        fun dismissStatusPicker() = mutableState.update { it.copy(statusPicker = null) }

        /**
         * Grava o status com a revisão lida. A folha fecha na hora; não há atualização otimista: a linha muda quando a
         * releitura volta. Revisão velha relê o dia e avisa; outra falha só avisa.
         */
        fun chooseStatus(status: TaskStatus) {
            val card = mutableState.value.statusPicker ?: return
            mutableState.update { it.copy(statusPicker = null, notice = null) }
            // Escolher o status que a tarefa já tem só fecha a folha.
            if (card.status == status) return
            viewModelScope.launch {
                try {
                    tasks.changeStatus(card.id, statusPatch(card, status, clock.now()))
                    load(silent = true)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (stale: StaleRevisionException) {
                    load(silent = true)
                    mutableState.update { it.copy(notice = STALE_STATUS_NOTICE) }
                } catch (failure: Exception) {
                    mutableState.update { it.copy(notice = FAILED_STATUS_NOTICE) }
                }
            }
        }

        /** A tela está à vista (resumida) ou não: a releitura das tarefas de agente só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        private fun hasOpenAgentTaskInWindow(): Boolean {
            val current = mutableState.value
            return hasOpenAgentTask(current.windowDays.flatMap { current.tasksByDay[it].orEmpty() })
        }

        /**
         * Com tarefa de agente em aberto na janela à vista (a semana, ou a lista contínua), relê a janela a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS], sem o esqueleto
         * e sem avisar de falha; para quando não sobra nenhuma ou a tela sai de vista. Uma leitura ainda em curso pula a batida.
         */
        private fun syncPolling() {
            polling.sync(active = { visible && hasOpenAgentTaskInWindow() }) {
                if (loadJob?.isActive == true) return@sync
                load(silent = true)
                loadJob?.join()
            }
        }

        fun retry() = load(silent = false)

        /**
         * O puxar para recarregar do modo "Por dia": relê a semana à vista sem o esqueleto, e o indicador gira até a
         * leitura acabar. Falha deixa os dias lidos e acende o erro com "Tentar de novo". Não faz nada com uma leitura
         * de esqueleto em curso, outro puxar em curso ou na lista contínua (ela relê ao chegar ao topo).
         */
        fun pull() {
            val current = mutableState.value
            if (current.mode != AgendaMode.Day || current.refreshing || current.load == AgendaLoad.Loading) return
            mutableState.update { it.copy(refreshing = true) }
            load(silent = true)
        }

        /**
         * Ao voltar ao app o dia pode ter virado e as tarefas mudado (o agente, outro
         * aparelho): relê a semana sem trocar a tela pelo esqueleto.
         */
        fun onResume() {
            val now = clock.now()
            val today = dayKeyOf(now)
            mutableState.update {
                if (today == it.todayKey) {
                    it
                } else {
                    it.copy(
                        todayKey = today,
                        selectedDay = if (it.selectedDay == it.todayKey) today else it.selectedDay,
                        anchorDay = if (it.anchorDay == it.todayKey) today else it.anchorDay,
                    )
                }
            }
            load(silent = true)
        }

        private fun load(silent: Boolean) {
            val window = mutableState.value.windowDays
            loadJob?.cancel()
            val ticket = ++generation
            loadingWeek = window.first()
            // Uma leitura com esqueleto (outro dia, outro modo) assume o lugar de um puxar em curso e o encerra.
            if (!silent) mutableState.update { it.copy(load = AgendaLoad.Loading, refreshing = false) }
            loadJob =
                viewModelScope.launch {
                    try {
                        val cards =
                            tasks.agenda(
                                zonedDayStart(window.first()),
                                zonedDayEnd(window.last()),
                                mutableState.value.viewMode.actor,
                            )
                        val byDay = agendaTasksByDay(cards)
                        val readAt = clock.now()
                        mutableState.update {
                            it.copy(
                                tasksByDay = it.tasksByDay + window.associateWith { day -> byDay[day] ?: emptyList() },
                                load = AgendaLoad.Idle,
                                now = readAt,
                                refreshing = false,
                            )
                        }
                        syncPolling()
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        // Uma releitura silenciosa que falha mantém a agenda que já está na tela; só o puxar a avisa.
                        mutableState.update {
                            if (!silent || it.refreshing || it.load == AgendaLoad.Loading) {
                                it.copy(load = AgendaLoad.Failed, refreshing = false)
                            } else {
                                it
                            }
                        }
                    } finally {
                        // Só a leitura mais recente solta a marca: uma cancelada termina depois que a nova começou.
                        if (generation == ticket) loadingWeek = null
                    }
                }
        }
    }
