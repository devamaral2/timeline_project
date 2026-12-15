package app.braid.mobile.ui.tasks

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.filterByFacets
import app.braid.mobile.domain.task.StaleRevisionException
import app.braid.mobile.domain.task.SubtaskTree
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskRepository
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.TaskTab
import app.braid.mobile.domain.task.TaskTabRows
import app.braid.mobile.domain.task.nestSubtasks
import app.braid.mobile.domain.task.oneRowPerSeries
import app.braid.mobile.domain.task.statusPatch
import app.braid.mobile.domain.task.tabsOf
import app.braid.mobile.domain.task.taskFacetDefs
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.zonedDayStart
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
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
const val STALE_TASK_NOT_RELOADED_NOTICE =
    "Esta tarefa mudou em outro lugar e não foi possível carregar a lista. Puxe para atualizar e tente de novo."
const val FAILED_TASK_LIST_NOTICE = "Não foi possível trocar o status. Tente novamente."
const val FAILED_TASK_PULL_NOTICE = "Não foi possível atualizar as tarefas. Tente novamente."

/**
 * [cards] é a última lista de tarefas com status lida com o texto buscado (só tarefas de pessoa), e `null` até a primeira
 * chegar; [reference] são as Sem status (a gaveta de mesmo nome). As fichas da gaveta de filtros ([selection]) estreitam as
 * duas no aparelho, sem nova leitura, e as gavetas repartem o que sobra por status (ADR 0047).
 */
data class TasksUiState(
    val cards: List<TaskCard>? = null,
    /** As tarefas Sem status (de referência), de hoje em diante; vazia enquanto a rota não responde (ou no servidor sem ela). */
    val reference: List<TaskCard> = emptyList(),
    /** A leitura falhou: a tela mostra o erro com "Tentar de novo". */
    val failed: Boolean = false,
    /** As gavetas abertas ou fechadas ao contrário do padrão delas ([TaskTab.collapsedByDefault]). */
    val flipped: Set<TaskTab> = emptySet(),
    /** As fichas escolhidas na gaveta de filtros, por faceta. */
    val selection: FacetSelection = emptyMap(),
    /** O que está escrito na busca; [query] é o texto já aplicado, depois da espera. */
    val typed: String = "",
    val query: String = "",
    /** As tarefas com a gaveta de subtarefas fechada; as gavetas começam abertas, as aninhadas também. */
    val closedSubtasks: Set<String> = emptySet(),
    /** A tarefa de pessoa cujo glifo de subtarefa foi tocado: a folha de status está aberta para ela. */
    val statusPicker: TaskCard? = null,
    /** As linhas que voltam à lista depois de o servidor recusar o gesto: abrem a altura em vez de aparecer de uma vez. */
    val arriving: Set<String> = emptySet(),
    val notice: String? = null,
    val saving: Boolean = false,
    /** As tarefas com a gravação do status e a releitura em curso: outro gesto nelas espera, as demais seguem livres. */
    val pending: Set<String> = emptySet(),
    /** O instante da última leitura: os textos calculados da linha ("hoje 18:30", "atrasada 1 dia") saem dele. */
    val now: Instant,
    /** Um puxar para recarregar está em curso: o indicador gira; as leituras automáticas não acendem isto. */
    val refreshing: Boolean = false,
) {
    /** Há ficha escolhida na gaveta de filtros. */
    val facetsOn: Boolean get() = facetSelectionCount(selection) > 0

    /** Quantos filtros estão ativos: as fichas e o texto buscado; o ponto da aba e o "Limpar". */
    val activeFilters: Int get() = facetSelectionCount(selection) + (if (query.isNotEmpty()) 1 else 0)

    /** Uma série vale uma linha só. É a lista antes das fichas: delas saem as fichas da gaveta e o "de 18" do título. */
    val listed: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) {
        oneRowPerSeries(latestPerTask(cards.orEmpty() + reference).filter { it.actor == TaskActor.Human })
    }

    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { taskFacetDefs(listed, now) }

    /** As fichas estreitam o que a leitura devolveu. A subtarefa que passa sem a principal vira linha. */
    val rows: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) { filterByFacets(listed, facetDefs, selection) }

    /** As fileiras da gaveta: as fichas de cada faceta (sem a de status, que as gavetas substituem), calculadas sobre [listed]. */
    val facetRows: List<FacetView> by lazy(LazyThreadSafetyMode.NONE) { facetViews(listed, facetDefs, selection) }

    /** A subtarefa cuja principal está nas linhas vai para a gaveta dela, e a cuja principal saiu continua linha. */
    val tree: SubtaskTree by lazy(LazyThreadSafetyMode.NONE) { nestSubtasks(rows) }

    /** As cinco gavetas, com as linhas de cada uma na ordem da tela; a subtarefa na gaveta da principal não entra nelas nem na contagem. */
    val tabs: List<TaskTabRows> by lazy(LazyThreadSafetyMode.NONE) { tabsOf(tree.roots) }

    /** As gavetas que aparecem: a vazia some, como as gavetas de antes. */
    val shownTabs: List<TaskTabRows> get() = tabs.filter { it.count > 0 }

    /** Quantas tarefas estão em Em aberto: o número do título do menu sem ficha escolhida. */
    val openCount: Int get() = tabs.first { it.tab == TaskTab.Open }.count

    fun isExpanded(tab: TaskTab): Boolean = tab.collapsedByDefault == (tab in flipped)

    fun isDrawerOpen(taskId: String): Boolean = taskId !in closedSubtasks
}

@HiltViewModel
class TasksViewModel
    @Inject
    constructor(
        private val tasks: TaskRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(TasksUiState(now = clock.now()))
        val state: StateFlow<TasksUiState> = mutableState.asStateFlow()

        /** Só a resposta da leitura mais recente entra na tela: um filtro trocado no meio não deixa lista velha. */
        private var latestRequest = 0
        private var searchJob: Job? = null

        init {
            viewModelScope.launch { refresh(quiet = false) }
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

        /** Limpa as fichas e a busca. */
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

        /** Abre ou fecha a gaveta de um status. */
        fun toggleTab(tab: TaskTab) =
            mutableState.update { it.copy(flipped = if (tab in it.flipped) it.flipped - tab else it.flipped + tab) }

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

        /** O glifo de uma subtarefa de pessoa, com qualquer status, abre a folha; o de agente não muda status. */
        fun openStatusPicker(card: TaskCard) {
            if (mutableState.value.saving || card.actor != TaskActor.Human) return
            mutableState.update { it.copy(statusPicker = card) }
        }

        fun dismissStatusPicker() = mutableState.update { it.copy(statusPicker = null) }

        /**
         * Grava o status com a revisão lida; a lista muda quando a releitura volta, sem atualização otimista. Revisão
         * velha relê a lista e avisa. Escolher o status que a tarefa já tem só fecha a folha.
         */
        fun chooseStatus(status: TaskStatus?) {
            val card = mutableState.value.statusPicker ?: return
            mutableState.update { it.copy(statusPicker = null) }
            if (mutableState.value.saving || card.id in mutableState.value.pending || status == card.status) return
            mutableState.update { it.copy(saving = true, pending = it.pending + card.id, notice = null) }
            viewModelScope.launch {
                try {
                    tasks.changeStatus(card.id, statusPatch(card, status, clock.now()))
                    refresh(quiet = false, settling = card.id)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (stale: StaleRevisionException) {
                    val reloaded = refresh(quiet = false, settling = card.id)
                    mutableState.update { it.copy(notice = if (reloaded) STALE_TASK_LIST_NOTICE else STALE_TASK_NOT_RELOADED_NOTICE) }
                } catch (failure: Exception) {
                    mutableState.update { it.copy(notice = FAILED_TASK_LIST_NOTICE).unblock(card.id) }
                } finally {
                    mutableState.update { it.copy(saving = false) }
                }
            }
        }

        /**
         * O gesto da linha (ADR 0047): a tarefa muda de gaveta na hora, sem esperar o servidor, e a contagem das gavetas acompanha. A
         * releitura que vem depois traz a revisão nova, e até ela acabar a tarefa não aceita outro gesto (mandaria a revisão
         * otimista e levaria 409); as outras seguem livres. Revisão velha relê e, só se a leitura foi aplicada, diz que a lista é a
         * atual; sem a leitura (falhou ou foi descartada por uma mais nova), a linha otimista sai e o aviso pede para atualizar. Qualquer outra falha devolve a linha, que volta
         * abrindo a altura, e avisa. A linha só é devolvida se ainda é a deste gesto: uma leitura mais nova (uma busca, por
         * exemplo) já refez a lista e manda no que está nela.
         */
        fun swipe(
            card: TaskCard,
            target: TaskStatus?,
        ) {
            if (card.actor != TaskActor.Human || card.status == target || card.id in mutableState.value.pending) return
            val now = clock.now()
            val moved = movedTo(card, target, now)
            mutableState.update { it.withMoved(card, moved).copy(pending = it.pending + card.id, notice = null) }
            viewModelScope.launch {
                try {
                    tasks.changeStatus(card.id, statusPatch(card, target, now))
                    refresh(quiet = true, settling = card.id)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (stale: StaleRevisionException) {
                    val reloaded = refresh(quiet = true, settling = card.id)
                    mutableState.update {
                        if (reloaded) {
                            it.copy(notice = STALE_TASK_LIST_NOTICE)
                        } else {
                            it.rolledBack(moved, card).copy(notice = STALE_TASK_NOT_RELOADED_NOTICE).unblock(card.id)
                        }
                    }
                } catch (failure: Exception) {
                    mutableState.update { it.rolledBack(moved, card).copy(notice = FAILED_TASK_LIST_NOTICE).unblock(card.id) }
                }
            }
        }

        /** Ao voltar à lista ela pode ter mudado (o agente, outro aparelho, a Agenda): relê sem trocar a tela pelo esqueleto. */
        fun onResume() {
            if (mutableState.value.cards != null) viewModelScope.launch { refresh(quiet = true) }
        }

        /**
         * Relê a lista com o texto buscado de agora. Falha vira o erro com "Tentar de novo"; uma releitura
         * silenciosa que falha mantém a lista que já está na tela (só o [pull] avisa). A leitura mais recente encerra o
         * puxar em curso, mesmo que ele tenha sido trocada por outra no meio do caminho. Devolve `true` só quando esta leitura
         * foi aplicada à lista: a que falhou ou foi atropelada por uma mais nova (o resultado descartado não corrige nada na
         * tela) devolve `false`, e quem precisa de uma lista autoritativa não a dá por lida. [settling] é a tarefa cuja gravação
         * esta leitura encerra: ela volta a aceitar gestos no mesmo instante em que a lista muda.
         */
        private suspend fun refresh(
            quiet: Boolean,
            settling: String? = null,
        ): Boolean {
            val request = ++latestRequest
            val current = mutableState.value
            try {
                // `tracked` só traz as tarefas de pessoa: as conversas e as agendadas dos agentes moram em Execuções.
                val list = tasks.tracked(current.query, TaskActor.Human).filter { it.actor == TaskActor.Human }
                // A gaveta Sem status vem de outra rota; um servidor sem ela (ou ela fora do ar) esvazia só a gaveta, nunca a lista.
                val today = zonedDayStart(dayKeyOf(clock.now()))
                val reference =
                    try {
                        tasks.reference(today).filter { it.actor == TaskActor.Human && matches(it, current.query) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        emptyList()
                    }
                if (request != latestRequest) {
                    // Descartada: a leitura mais nova manda na lista, e esta não provou nada sobre o que está na tela.
                    mutableState.update { it.unblock(settling) }
                    return false
                }
                mutableState.update {
                    it
                        .copy(
                            cards = list,
                            reference = reference,
                            arriving = emptySet(),
                            failed = false,
                            refreshing = false,
                            notice = it.notice.takeUnless { notice -> notice == FAILED_TASK_PULL_NOTICE },
                            now = clock.now(),
                        ).unblock(settling)
                }
                return true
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
                        }.unblock(settling)
                    }
                } else {
                    mutableState.update { it.unblock(settling) }
                }
                return false
            }
        }
    }

/**
 * A busca por texto da gaveta Sem status, que a rota não faz: o nome, a descrição ou uma tag contém o texto, sem diferenciar
 * maiúsculas, como a lista do web; texto vazio deixa tudo passar.
 */
internal fun matches(
    card: TaskCard,
    query: String,
): Boolean =
    query.isEmpty() ||
        (listOf(card.name, card.description) + card.tags).any { it.contains(query, ignoreCase = true) }

/**
 * Uma linha por tarefa: as duas leituras (com status e Sem status) não vêm do mesmo instante, e a tarefa que mudou de gaveta
 * entre elas aparece nas duas. Fica a de revisão mais alta (a mais nova); empate fica a primeira lida.
 */
internal fun latestPerTask(cards: List<TaskCard>): List<TaskCard> {
    val newest = HashMap<String, TaskCard>()
    for (card in cards) {
        val known = newest[card.id]
        if (known == null || card.revision > known.revision) newest[card.id] = card
    }
    return cards.map { newest.getValue(it.id) }.distinctBy { it.id }
}

/**
 * O cartão como o servidor o deixa depois do gesto, para a lista mudar de gaveta antes da resposta: a reservada perde as datas e os
 * lembretes e solta a série; a revisão sobe e a última alteração é agora.
 */
internal fun movedTo(
    card: TaskCard,
    target: TaskStatus?,
    now: Instant,
): TaskCard {
    val moved = card.copy(status = target, revision = card.revision + 1, updatedAt = now)
    if (target != TaskStatus.Reserved) return moved
    return moved.copy(
        startedAt = null,
        estimatedFinishAt = null,
        notifyOffsetsMinutes = emptyList(),
        recurrence = card.recurrence?.copy(detached = true),
    )
}

/** A tarefa [id] volta a aceitar gestos. */
private fun TasksUiState.unblock(id: String?): TasksUiState = if (id == null) this else copy(pending = pending - id)

/** Devolve [original] no lugar de [optimistic], mas só se a linha otimista ainda está na tela: uma leitura mais nova a trocou. */
private fun TasksUiState.rolledBack(
    optimistic: TaskCard,
    original: TaskCard,
): TasksUiState {
    val owned = cards.orEmpty().any { it == optimistic } || reference.any { it == optimistic }
    return if (owned) withMoved(optimistic, original).copy(arriving = arriving + original.id) else this
}

/** Troca [from] por [to] na lista a que cada um pertence: com status, a de acompanhadas; sem status, a de referência. */
private fun TasksUiState.withMoved(
    from: TaskCard,
    to: TaskCard,
): TasksUiState {
    val tracked = cards.orEmpty().filter { it.id != from.id }
    val untracked = reference.filter { it.id != from.id }
    return copy(
        cards =
            if (cards == null) {
                null
            } else if (to.status == null) {
                tracked
            } else {
                tracked + to
            },
        reference = if (to.status == null) untracked + to else untracked,
    )
}
