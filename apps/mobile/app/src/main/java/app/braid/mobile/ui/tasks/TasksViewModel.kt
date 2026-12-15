package app.braid.mobile.ui.tasks

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.filterByFacets
import app.braid.mobile.domain.swipe.Leaving
import app.braid.mobile.domain.swipe.SwipeLanding
import app.braid.mobile.domain.swipe.SwipeTone
import app.braid.mobile.domain.swipe.placeLeaving
import app.braid.mobile.domain.swipe.showLeaving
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
import app.braid.mobile.domain.task.tabOfStatus
import app.braid.mobile.domain.task.tabsOf
import app.braid.mobile.domain.task.taskFacetDefs
import app.braid.mobile.domain.time.AppClock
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
 * [cards] é a última lista de tarefas com status lida com o texto buscado (só tarefas de pessoa), e `null` até a primeira chegar:
 * a Sem status não está aqui, mora na Agenda. As fichas da gaveta de filtros ([selection]) a estreitam no aparelho, sem nova
 * leitura, e as quatro abas repartem o que sobra por status (ADR 0047, spec "Deslizar com paradas").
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
    /** As tarefas com a gaveta de subtarefas fechada; as gavetas começam abertas, as aninhadas também. */
    val closedSubtasks: Set<String> = emptySet(),
    /** A tarefa de pessoa cujo glifo de subtarefa foi tocado: a folha de status está aberta para ela. */
    val statusPicker: TaskCard? = null,
    /**
     * As linhas de saída depois de um gesto, como eram ao soltar: ficam na aba e na posição de antes até a animação terminar
     * (`placeLeaving`). A tela segue a animação, não a rede: contagens e cartão só mudam quando a linha passa a mostrar o estado
     * novo (`showLeaving`).
     */
    val leaving: Map<String, Leaving<TaskCard>> = emptyMap(),
    /** A aba para onde uma linha está indo, e a cor da ação: a aba toma essa cor enquanto a linha fecha. */
    val landing: SwipeLanding<TaskTab>? = null,
    /**
     * Por tarefa, quantas vezes um gesto dela não gravou: a chave da linha leva o número, e só a que falhou se refaz e volta ao
     * lugar; as outras linhas seguem a animação delas.
     */
    val retries: Map<String, Int> = emptyMap(),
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
        oneRowPerSeries(cards.orEmpty().filter { it.actor == TaskActor.Human })
    }

    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { taskFacetDefs(listed, now) }

    /** As fichas estreitam o que a leitura devolveu. A subtarefa que passa sem a principal vira linha. */
    val rows: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) { filterByFacets(listed, facetDefs, selection) }

    /** As fileiras da gaveta: as fichas de cada faceta, calculadas sobre [listed]. */
    val facetRows: List<FacetView> by lazy(LazyThreadSafetyMode.NONE) { facetViews(listed, facetDefs, selection) }

    /** A lista como a faixa a conta: a linha de saída vale o que era até passar a mostrar o estado novo. */
    private val shownList: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) { showLeaving(listed, leaving) { it.id } }

    /**
     * As quatro abas com as contagens que a faixa mostra; a subtarefa na gaveta da principal não entra nelas nem na contagem.
     * A linha de saída só conta na aba de destino depois de passar a mostrar o estado novo.
     */
    val tabs: List<TaskTabRows> by lazy(LazyThreadSafetyMode.NONE) {
        tabsOf(nestSubtasks(filterByFacets(shownList, facetDefs, selection)).roots)
    }

    /** As linhas como a lista as põe: a que está de saída ainda aparece na aba e na posição de antes do gesto. */
    private val placedRows: List<TaskCard> by lazy(LazyThreadSafetyMode.NONE) {
        filterByFacets(placeLeaving(listed, leaving) { it.id }, facetDefs, selection)
    }

    /** A subtarefa cuja principal está nas linhas vai para a gaveta dela, e a cuja principal saiu continua linha. */
    val tree: SubtaskTree by lazy(LazyThreadSafetyMode.NONE) { nestSubtasks(placedRows) }

    /** As quatro abas com as linhas onde a lista as põe, na ordem de cada uma. */
    val placedTabs: List<TaskTabRows> by lazy(LazyThreadSafetyMode.NONE) { tabsOf(tree.roots) }

    /** A tarefa que a linha desenha, por id: a de antes até a linha passar a mostrar o estado novo, depois a de agora. */
    val latest: Map<String, TaskCard> by lazy(LazyThreadSafetyMode.NONE) { shownList.associateBy { it.id } }

    /** Nenhuma aba tem linha: a tela mostra o vazio inteiro em vez da faixa. */
    val isEmpty: Boolean get() = placedTabs.all { it.count == 0 }

    /** Quantas tarefas estão em Em aberto: o número do título do menu sem ficha escolhida. */
    val openCount: Int get() = tabs.first { it.tab == TaskTab.Open }.count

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

        /** Os gestos soltos que a linha ainda não terminou, por tarefa: o que o gesto viu e o que ele já mudou no cartão. */
        private val pendingSwipes = HashMap<String, PendingSwipe>()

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
         * Ao soltar numa parada (ADR 0047, spec "Deslizar com paradas"): a gravação parte já, com a revisão lida, e a linha fica
         * guardada como era, na aba e na posição de antes, até a animação terminar ([swipeLeave]). A releitura que vem depois traz
         * a revisão nova, e até ela acabar a tarefa não aceita outro gesto (mandaria a revisão otimista e levaria 409); as outras
         * seguem livres. Revisão velha relê e, só se a leitura foi aplicada, diz que a lista é a atual; sem a leitura (falhou ou
         * foi descartada por uma mais nova), o cartão antecipado é desfeito e o aviso pede para atualizar. Qualquer outra falha
         * devolve a linha e avisa. O gesto guarda a revisão que viu: o cartão que a lista tiver com outra revisão é do servidor e
         * nenhum passo do gesto o toca.
         */
        fun swipeCommit(
            card: TaskCard,
            target: TaskStatus,
        ) {
            if (card.actor != TaskActor.Human || card.status == target || card.id in mutableState.value.pending) return
            val now = clock.now()
            val swipe = PendingSwipe(card, target)
            pendingSwipes[card.id] = swipe
            mutableState.update {
                it.copy(
                    leaving = it.leaving + (card.id to (it.leaving[card.id] ?: Leaving(card))),
                    pending = it.pending + card.id,
                    notice = null,
                )
            }
            viewModelScope.launch {
                try {
                    tasks.changeStatus(card.id, statusPatch(card, target, now))
                    refresh(quiet = true, settling = card.id)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (stale: StaleRevisionException) {
                    // A releitura traz o cartão do servidor; só se ela não foi aplicada o cartão antecipado é desfeito.
                    val reloaded = refresh(quiet = true, settling = card.id)
                    swipeFailed(swipe, if (reloaded) STALE_TASK_LIST_NOTICE else STALE_TASK_NOT_RELOADED_NOTICE, undo = !reloaded)
                } catch (failure: Exception) {
                    swipeFailed(swipe, FAILED_TASK_LIST_NOTICE, undo = true)
                }
            }
        }

        /**
         * O gesto não gravou: a linha deixa de estar de saída e só ela se refaz. O cartão antecipado volta a ser o de antes se
         * [undo] e se ainda é ele que está na lista (o que o servidor trouxe depois fica como veio, mesmo com a mesma revisão).
         */
        private fun swipeFailed(
            swipe: PendingSwipe,
            notice: String,
            undo: Boolean,
        ) {
            val id = swipe.card.id
            val current = pendingSwipes[id] === swipe
            if (current) pendingSwipes.remove(id)
            mutableState.update {
                val restored = swipe.applied?.takeIf { undo }
                it
                    .copy(
                        cards = it.cards?.map { item -> if (item.id == id && item == restored) swipe.card else item },
                        leaving = if (current) it.leaving - id else it.leaving,
                        landing = null,
                        retries = if (current) it.retries + (id to (it.retries[id] ?: 0) + 1) else it.retries,
                        notice = notice,
                    ).unblock(id)
            }
        }

        /**
         * A linha passou a mostrar o estado novo: as abas passam a contar o cartão novo e a aba de destino toma a cor da ação. O
         * cartão é antecipado só se ainda é o que o gesto viu (mesma revisão): se a releitura já trouxe outro, ele fica como veio.
         * Um gesto que falhou ou já terminou não faz nada (a linha pode avisar de novo ao sair da composição).
         */
        fun swipeChange(
            card: TaskCard,
            target: TaskStatus,
        ) {
            val swipe = pendingSwipes[card.id] ?: return
            val now = clock.now()
            mutableState.update {
                it.copy(
                    cards =
                        it.cards?.map { item ->
                            if (item.id == card.id && item.revision == swipe.card.revision && item.status != target) {
                                movedTo(item, target, now).also { moved -> swipe.applied = moved }
                            } else {
                                item
                            }
                        },
                    leaving = it.leaving[card.id]?.let { entry -> it.leaving + (card.id to entry.copy(shown = true)) } ?: it.leaving,
                    landing = tabOfStatus(target)?.let { tab -> SwipeLanding(tab, swipeToneOf(target)) },
                )
            }
        }

        /** A linha terminou de sair: daqui em diante ela mora na aba do status novo. */
        fun swipeLeave(card: TaskCard) {
            pendingSwipes.remove(card.id)
            mutableState.update { it.copy(leaving = it.leaving - card.id, landing = null) }
        }

        /** Ao voltar à lista ela pode ter mudado (o agente, outro aparelho, a Agenda): relê sem trocar a tela pelo esqueleto. */
        fun onResume() {
            if (mutableState.value.cards != null) viewModelScope.launch { refresh(quiet = true) }
        }

        /**
         * Relê a lista com o texto buscado de agora; devolve se a lista está em dia (a leitura chegou ou outra, mais nova, a
         * substituiu). Falha vira o erro com "Tentar de novo"; uma releitura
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
                if (request != latestRequest) {
                    // Descartada: a leitura mais nova manda na lista, e esta não provou nada sobre o que está na tela.
                    mutableState.update { it.unblock(settling) }
                    return false
                }
                mutableState.update {
                    it
                        .copy(
                            cards = list,
                            failed = false,
                            refreshing = false,
                            // Uma leitura aplicada responde aos avisos de lista que não carregou; os outros ficam.
                            notice =
                                it.notice.takeUnless { notice ->
                                    notice == FAILED_TASK_PULL_NOTICE ||
                                        notice == STALE_TASK_NOT_RELOADED_NOTICE
                                },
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
                            // Um puxar que falha deixa a lista e avisa; no erro da primeira leitura o erro já está na tela. O aviso de
                            // conflito com a lista não recarregada fica: ele já pede para atualizar e diz por quê.
                            it.refreshing && !it.failed && it.notice == STALE_TASK_NOT_RELOADED_NOTICE -> it.copy(refreshing = false)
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

/** Um gesto solto cuja linha ainda não terminou: o cartão que ele viu e o antecipado que pôs na lista (se já pôs). */
private class PendingSwipe(
    val card: TaskCard,
    val target: TaskStatus,
    var applied: TaskCard? = null,
)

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

/** A cor que a aba de destino toma: a da ação que levou a tarefa a [status]. */
internal fun swipeToneOf(status: TaskStatus?): SwipeTone =
    when (status) {
        TaskStatus.Done -> SwipeTone.Success
        TaskStatus.Reserved -> SwipeTone.Warning
        TaskStatus.Cancel -> SwipeTone.Destructive
        else -> SwipeTone.Muted
    }

/** A tarefa [id] volta a aceitar gestos. */
private fun TasksUiState.unblock(id: String?): TasksUiState = if (id == null) this else copy(pending = pending - id)
