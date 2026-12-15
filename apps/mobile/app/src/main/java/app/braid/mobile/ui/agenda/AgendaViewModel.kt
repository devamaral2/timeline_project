package app.braid.mobile.ui.agenda

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agenda.AgendaRow
import app.braid.mobile.domain.agenda.FreeTimeRepository
import app.braid.mobile.domain.agenda.agendaRowsOf
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.passesFacets
import app.braid.mobile.domain.task.StaleRevisionException
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskRepository
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.agendaTasksByDay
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
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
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
    /**
     * Por tarefa, quantas vezes um gesto dela não gravou: a chave da linha leva o número, e só a que falhou se refaz e volta ao
     * lugar; as outras linhas seguem a animação delas.
     */
    val retries: Map<String, Int> = emptyMap(),
    /** O aviso da última troca de status que não gravou; some quando a próxima começa. */
    val notice: String? = null,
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
    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { taskFacetDefs(loadedCards, now) }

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

        /**
         * As gravações que partiram de um gesto e esperam a linha terminar, uma por tarefa: a tarefa que cai em dois dias tem
         * duas linhas, mas só a do gesto aceito (o dia que a gravou) muda o cartão, termina o gesto e recebe o resultado.
         */
        private val swipeSaves = HashMap<String, AgendaSave>()

        init {
            // A agenda só tem tarefa de pessoa: o modo de visualização (Você, Agentes) é dos artefatos e não a muda.
            load(silent = false)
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
                return
            }
            if (dayKey == current.selectedDay) return
            mutableState.update { it.copy(selectedDay = dayKey) }
            if (dayKey !in current.tasksByDay && loadingWeek != weekOf(dayKey).first()) load(silent = false)
        }

        /**
         * O gesto da linha (ADR 0047, spec "Deslizar com paradas"), nos três momentos do `SwipeableRow`. Ao soltar a gravação
         * parte e fica guardada por tarefa, com o [dayKey] da linha que a soltou: a tarefa que cai em dois dias tem duas linhas, e
         * um segundo gesto enquanto há gravação em curso da mesma tarefa não grava de novo. Quando a linha passa a mostrar o status
         * novo, a tela antecipa o cartão só no status (o glifo troca; a que vai sair ainda fica com as datas dela). Quando a linha
         * termina, a que sai do dia (Reservada, Cancelada) some, e só então a agenda relê: uma releitura antes cortaria a animação
         * pela metade.
         */
        fun swipeCommit(
            card: TaskCard,
            target: TaskStatus,
            dayKey: String? = null,
        ) {
            if (card.actor != TaskActor.Human || card.status == target || card.id in swipeSaves) return
            val now = clock.now()
            mutableState.update { it.copy(notice = null) }
            val deferred =
                viewModelScope.async {
                    try {
                        tasks.changeStatus(card.id, statusPatch(card, target, now))
                        null
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        failure
                    }
                }
            swipeSaves[card.id] = AgendaSave(card, dayKey, deferred)
        }

        /**
         * A linha passou a mostrar o status novo. Só muda o status do cartão: a Reservada continua com o início e o fim na linha até
         * sair (o servidor é que os apaga). O cartão só é antecipado se ainda é o que o gesto viu (mesma revisão).
         */
        fun swipeChange(
            card: TaskCard,
            target: TaskStatus,
            dayKey: String? = null,
        ) {
            val save = swipeSaves[card.id]?.takeIf { it.dayKey == dayKey } ?: return
            val now = clock.now()
            mutableState.update {
                it.mappingCard(card.id) { item ->
                    if (item.revision == save.card.revision && item.status != target) {
                        item.copy(status = target, revision = item.revision + 1, updatedAt = now).also { moved -> save.applied = moved }
                    } else {
                        item
                    }
                }
            }
        }

        /**
         * A linha terminou: a que sai do dia some; a releitura espera a gravação e traz a revisão nova, ou o aviso da falha. Se a
         * gravação falhou, o cartão de antes volta antes de a releitura chegar (e fica se ela também falhar), para a tarefa não
         * sumir da agenda nem ficar com o status que não gravou.
         */
        fun swipeLeave(
            card: TaskCard,
            target: TaskStatus,
            dayKey: String? = null,
        ) {
            val save = swipeSaves[card.id]?.takeIf { it.dayKey == dayKey } ?: return
            swipeSaves.remove(card.id)
            var removedAt = emptyMap<String, Int>()
            if (target == TaskStatus.Reserved || target == TaskStatus.Cancel) {
                mutableState.update {
                    removedAt = it.positionsOf(card.id)
                    it.mappingCard(card.id) { null }
                }
            }
            viewModelScope.launch {
                val failure = save.deferred.await()
                if (failure != null) {
                    mutableState.update {
                        it
                            .restoring(save, removedAt)
                            .copy(
                                retries = it.retries + (card.id to (it.retries[card.id] ?: 0) + 1),
                                notice = if (failure is StaleRevisionException) STALE_STATUS_NOTICE else FAILED_STATUS_NOTICE,
                            )
                    }
                }
                load(silent = true)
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
                                null,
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

/** Uma gravação de gesto: o cartão que a linha tinha ao soltar, o dia da linha, a gravação e o cartão antecipado (se já pôs). */
private class AgendaSave(
    val card: TaskCard,
    val dayKey: String?,
    val deferred: Deferred<Exception?>,
    var applied: TaskCard? = null,
)

/** Troca o cartão [id] em todos os dias onde ele está pelo que [transform] devolve; `null` o tira. A ordem do dia não muda. */
private fun AgendaUiState.mappingCard(
    id: String,
    transform: (TaskCard) -> TaskCard?,
): AgendaUiState =
    copy(
        tasksByDay =
            tasksByDay.mapValues { (_, cards) ->
                if (cards.none { it.id == id }) cards else cards.mapNotNull { if (it.id == id) transform(it) else it }
            },
    )

/** Em que posição de cada dia lido o cartão [id] está. */
private fun AgendaUiState.positionsOf(id: String): Map<String, Int> =
    tasksByDay.mapNotNull { (day, cards) -> cards.indexOfFirst { it.id == id }.takeIf { it >= 0 }?.let { day to it } }.toMap()

/**
 * Devolve o cartão que o gesto viu: onde a tarefa saiu do dia ([removedAt]) ela volta à posição de antes, e onde ficou com o
 * cartão antecipado ele é trocado. O que a leitura trouxe depois (outro cartão) não é tocado.
 */
private fun AgendaUiState.restoring(
    save: AgendaSave,
    removedAt: Map<String, Int>,
): AgendaUiState =
    copy(
        tasksByDay =
            tasksByDay.mapValues { (day, cards) ->
                when {
                    cards.any { it.id == save.card.id } -> cards.map { if (it.id == save.card.id && it == save.applied) save.card else it }
                    day in removedAt -> cards.toMutableList().also { it.add(removedAt.getValue(day).coerceIn(0, it.size), save.card) }
                    else -> cards
                }
            },
    )
