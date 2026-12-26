package app.braid.mobile.ui.threads

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.swipe.Leaving
import app.braid.mobile.domain.swipe.SwipeLanding
import app.braid.mobile.domain.swipe.SwipeTone
import app.braid.mobile.domain.swipe.placeLeaving
import app.braid.mobile.domain.swipe.showLeaving
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadFilter
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.canChangeSituation
import app.braid.mobile.domain.thread.filterThreads
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.isThreadRunning
import app.braid.mobile.domain.thread.threadFacetDefs
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.ui.externalwrite.PendingApprovals
import app.braid.mobile.ui.taskedit.ScheduledActivation
import app.braid.mobile.ui.taskedit.activation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject
import app.braid.mobile.domain.filters.toggleFacet as toggledFacet

const val THREADS_LOADING_TEXT = "Carregando threads…"
const val THREADS_FAILED_TEXT = "Não foi possível carregar as threads."
const val THREADS_PULL_FAILED_TEXT = "Não foi possível atualizar as threads. Tente novamente."
const val THREADS_MORE_FAILED_TEXT = "Não foi possível carregar mais threads. Tente novamente."

/** Quantas threads cada página pede: as de atividade mais recente. */
const val THREADS_PAGE_SIZE = 50

sealed interface ThreadsUiState {
    data object Loading : ThreadsUiState

    data object Failed : ThreadsUiState

    data class Content(
        val threads: List<Thread>,
        /** O projeto por id, para a linha dizer a qual projeto a thread pertence (nome e marca). */
        val projects: Map<String, Project>,
        val nextCursor: String?,
        val now: Instant,
        val refreshing: Boolean = false,
        val loadingMore: Boolean = false,
        val notice: String? = null,
        /** A busca e as fichas de projeto da gaveta de filtros. */
        val filter: ThreadFilter = ThreadFilter(),
        /**
         * As threads de saída depois de um gesto, como eram ao soltar: ficam na aba e na posição de antes até a animação terminar,
         * e contagens e linha só mudam quando a linha passa a mostrar o estado novo (a tela segue a animação, não a rede).
         */
        val leaving: Map<String, Leaving<Thread>> = emptyMap(),
        /** A aba para onde uma linha está indo, e a cor da ação: a aba toma essa cor enquanto a linha fecha. */
        val landing: SwipeLanding<ThreadGroup>? = null,
        /** Por thread, quantas vezes um gesto dela não gravou: a chave da linha leva o número, e só a que falhou se refaz. */
        val retries: Map<String, Int> = emptyMap(),
        /** O "Ativar" em voo ou recusado, pela thread. */
        val activations: Map<String, ScheduledActivation> = emptyMap(),
        /** Quantos pedidos de aprovação esperam a pessoa, pela thread. */
        val approvals: Map<String, Int> = emptyMap(),
    ) : ThreadsUiState {
        /** O nome do projeto por id: a busca e as fichas da gaveta olham por ele. */
        val projectNames: Map<String, String> get() = projects.mapValues { it.value.name }

        /** Há busca ou ficha escolhida na gaveta. */
        val filtering: Boolean get() = filter.active

        /** As threads que a lista reparte em grupos: todas, ou as que passam na busca e nas fichas. */
        val shown: List<Thread> get() = if (filtering) filterThreads(threads, filter, projectNames) else threads

        /** As threads como a faixa as conta: a de saída vale o que era até a linha passar a mostrar o estado novo. */
        private val shownThreads: List<Thread> get() = showLeaving(threads, leaving) { it.id }

        /** As threads de cada aba, com as contagens que a faixa mostra. */
        val groups: Map<ThreadGroup, List<Thread>>
            get() = groupThreads(if (filtering) filterThreads(shownThreads, filter, projectNames) else shownThreads)

        /** As threads de cada aba onde a lista as põe: a de saída ainda aparece na aba e na posição de antes do gesto. */
        val placedGroups: Map<ThreadGroup, List<Thread>>
            get() {
                val placed = placeLeaving(threads, leaving) { it.id }
                return groupThreads(if (filtering) filterThreads(placed, filter, projectNames) else placed)
            }

        /** A thread que a linha desenha, por id: a de antes até a linha passar a mostrar o estado novo, depois a de agora. */
        val latest: Map<String, Thread> get() = shownThreads.associateBy { it.id }

        /** As fileiras da gaveta: as fichas contam as threads que a busca deixa (sem as fichas), como no web. */
        val facetRows: List<FacetView>
            get() {
                val searched = filterThreads(threads, filter.copy(selection = emptyMap()), projectNames)
                return facetViews(searched, threadFacetDefs(projectNames), filter.selection)
            }
    }
}

/**
 * As threads do usuário (ADR 0045), da atividade mais recente para a mais antiga, por `GET /api/threads`. Com alguma andando e a
 * tela à vista, a primeira página se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS], em silêncio. Quem reparte as
 * threads em grupos é a tela (`groupThreads`), como o web.
 */
@HiltViewModel
class ThreadsViewModel
    @Inject
    constructor(
        private val threads: ThreadRepository,
        private val scheduledTasks: ScheduledTaskRepository,
        private val projects: ProjectRepository,
        private val clock: AppClock,
        writes: ExternalWriteRepository = ExternalWriteRepository.None,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow<ThreadsUiState>(ThreadsUiState.Loading)
        val state: StateFlow<ThreadsUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope)
        private val approvals =
            PendingApprovals(writes, viewModelScope, { it.threadId }) { waiting -> updateContent { it.copy(approvals = waiting) } }

        init {
            load()
        }

        fun retry() = load()

        /** A busca por título da gaveta de filtros. Estreita a lista no aparelho: não lê nada da rede. */
        fun search(text: String) = updateContent { it.copy(filter = it.filter.copy(query = text)) }

        /** Marca ou desmarca uma ficha de projeto da gaveta. */
        fun toggleFacet(
            facetId: String,
            value: String,
        ) = updateContent { it.copy(filter = it.filter.copy(selection = toggledFacet(it.filter.selection, facetId, value))) }

        /** Limpa a busca e as fichas: a lista volta inteira. */
        fun clearFilters() = updateContent { it.copy(filter = ThreadFilter()) }

        private fun load() {
            mutableState.value = ThreadsUiState.Loading
            viewModelScope.launch {
                val page = readFirst()
                mutableState.value =
                    if (page != null) {
                        ThreadsUiState.Content(page.items, names(), page.nextCursor, clock.now())
                    } else {
                        ThreadsUiState.Failed
                    }
                (mutableState.value as? ThreadsUiState.Content)?.let { approvals.read(it.approvalsKey()) }
                syncPolling()
            }
        }

        fun pull() {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val page = readFirst()
                    updateContent {
                        if (page == null) {
                            it.copy(notice = THREADS_PULL_FAILED_TEXT)
                        } else {
                            it.copy(threads = page.items, nextCursor = page.nextCursor, now = clock.now(), notice = null)
                        }
                    }
                    (mutableState.value as? ThreadsUiState.Content)?.let { approvals.read(it.approvalsKey()) }
                    syncPolling()
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** A página seguinte, ao fim da lista; as threads que a releitura já trouxe não se repetem. */
        fun loadMore() {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            val cursor = content.nextCursor ?: return
            if (content.loadingMore) return
            updateContent { it.copy(loadingMore = true) }
            viewModelScope.launch {
                val page =
                    try {
                        threads.page(THREADS_PAGE_SIZE, cursor)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        null
                    }
                updateContent {
                    if (page == null) {
                        it.copy(loadingMore = false, notice = THREADS_MORE_FAILED_TEXT)
                    } else {
                        val known = it.threads.map(Thread::id).toSet()
                        it.copy(
                            threads = it.threads + page.items.filterNot { thread -> thread.id in known },
                            nextCursor = page.nextCursor,
                            loadingMore = false,
                            notice = null,
                        )
                    }
                }
            }
        }

        /** "Ativar" da linha: aceito, a thread deixa de aguardar na hora e a lista se relê. */
        fun activate(threadId: String) {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            val thread = content.threads.firstOrNull { it.id == threadId } ?: return
            if (!thread.awaitingActivation || content.activations[threadId]?.activating == true) return
            updateContent { it.copy(activations = it.activations + (threadId to ScheduledActivation(activating = true))) }
            viewModelScope.launch {
                val activation = scheduledTasks.activation(threadId)
                if (activation.activated) {
                    updateContent { current ->
                        current.copy(
                            threads = current.threads.map { if (it.id == threadId) it.activated() else it },
                            activations = current.activations - threadId,
                        )
                    }
                    refreshQuietly()
                } else {
                    updateContent { it.copy(activations = it.activations + (threadId to activation)) }
                }
            }
        }

        /**
         * Ao soltar numa parada (spec "Deslizar com paradas"): a gravação parte já, e a linha fica guardada como era, na aba e na
         * posição de antes, até a animação terminar ([swipeLeave]). Se o servidor recusa, a thread volta ao que era e a tela
         * avisa. A rotina e a agendada de uma vez não deslizam: nada acontece.
         */
        fun swipeCommit(
            threadId: String,
            target: ThreadSituation,
        ) {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            val thread = content.threads.firstOrNull { it.id == threadId } ?: return
            if (!canChangeSituation(thread) || thread.situation == target) return
            val before = thread.situation
            updateContent { it.copy(leaving = it.leaving + (threadId to (it.leaving[threadId] ?: Leaving(thread))), notice = null) }
            viewModelScope.launch {
                try {
                    val saved = threads.setSituation(threadId, target)
                    setSituationOf(threadId, saved.thread.situation)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    setSituationOf(threadId, before)
                    updateContent {
                        it.copy(
                            leaving = it.leaving - threadId,
                            landing = null,
                            retries = it.retries + (threadId to (it.retries[threadId] ?: 0) + 1),
                            notice = SITUATION_FAILED_TEXT,
                        )
                    }
                }
            }
        }

        /** A linha passou a mostrar a situação nova: as abas passam a contá-la e a de destino toma a cor da ação. */
        fun swipeChange(
            threadId: String,
            target: ThreadSituation,
        ) {
            val entry = (mutableState.value as? ThreadsUiState.Content)?.leaving?.get(threadId) ?: return
            setSituationOf(threadId, target)
            updateContent {
                it.copy(
                    leaving = it.leaving + (threadId to entry.copy(shown = true)),
                    landing = SwipeLanding(groupOfSituation(target), swipeToneOfSituation(target)),
                )
            }
        }

        /** A linha terminou de sair: daqui em diante ela mora na aba da situação nova. */
        fun swipeLeave(threadId: String) = updateContent { it.copy(leaving = it.leaving - threadId, landing = null) }

        /**
         * Troca a situação de uma thread. A linha muda de grupo na hora; a recusa do servidor a devolve ao que era e avisa. Escolher
         * a que a thread já tem não grava nada, e a thread com agendamento em pé não muda (o servidor responderia 409).
         */
        fun choose(
            threadId: String,
            situation: ThreadSituation,
        ) {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            val thread = content.threads.firstOrNull { it.id == threadId } ?: return
            if (!canChangeSituation(thread) || thread.situation == situation) return
            val before = thread.situation
            setSituationOf(threadId, situation)
            updateContent { it.copy(notice = null) }
            viewModelScope.launch {
                try {
                    val saved = threads.setSituation(threadId, situation)
                    setSituationOf(threadId, saved.thread.situation)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    setSituationOf(threadId, before)
                    updateContent { it.copy(notice = SITUATION_FAILED_TEXT) }
                }
            }
        }

        private fun setSituationOf(
            threadId: String,
            situation: ThreadSituation,
        ) = updateContent { content ->
            content.copy(threads = content.threads.map { if (it.id == threadId) it.copy(situation = situation) else it })
        }

        /** A tela está à vista ou não; voltar a ela relê a lista (a decisão tomada no detalhe muda o grupo). */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && mutableState.value is ThreadsUiState.Content) {
                viewModelScope.launch { refreshQuietly(returning = true) }
            }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(
                active = { visible && (mutableState.value as? ThreadsUiState.Content)?.threads?.any(::isThreadRunning) == true },
            ) { refreshQuietly() }
        }

        /** Relê a primeira página e a põe na frente das que já estavam; o que a pessoa já carregou além dela fica. */
        private suspend fun refreshQuietly(returning: Boolean = false) {
            val page = readFirst()
            if (page != null) {
                updateContent {
                    val fresh = page.items.map(Thread::id).toSet()
                    val extended = it.threads.size > THREADS_PAGE_SIZE
                    val rest = if (extended) it.threads.filterNot { thread -> thread.id in fresh } else emptyList()
                    it.copy(threads = page.items + rest, nextCursor = if (extended) it.nextCursor else page.nextCursor, now = clock.now())
                }
            }
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            if (returning) approvals.read(content.approvalsKey()) else approvals.readIfChanged(content.approvalsKey())
        }

        // Muda quando uma thread anda ou termina: é quando um pedido pode ter nascido ou sido decidido.
        private fun ThreadsUiState.Content.approvalsKey(): String = threads.joinToString { "${it.id}:${it.status}:${it.updatedAt}" }

        private suspend fun readFirst() =
            try {
                threads.page(THREADS_PAGE_SIZE)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }

        // O projeto é um enfeite da linha: sem a lista de projetos a thread aparece sem ele.
        private suspend fun names(): Map<String, Project> =
            try {
                projects.list().associateBy { it.id }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                emptyMap()
            }

        private fun updateContent(transform: (ThreadsUiState.Content) -> ThreadsUiState.Content) {
            mutableState.update { (it as? ThreadsUiState.Content)?.let(transform) ?: it }
        }
    }

/** A aba onde uma thread cai ao ganhar [situation]. */
internal fun groupOfSituation(situation: ThreadSituation): ThreadGroup = ThreadGroup.entries.first { it.situation == situation }

/** A cor que a aba de destino toma: a da ação que levou a thread a [situation]. */
internal fun swipeToneOfSituation(situation: ThreadSituation): SwipeTone =
    when (situation) {
        ThreadSituation.Finished -> SwipeTone.Success
        ThreadSituation.Reserved -> SwipeTone.Warning
        else -> SwipeTone.Muted
    }
