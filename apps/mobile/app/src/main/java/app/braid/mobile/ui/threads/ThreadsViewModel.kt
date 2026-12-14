package app.braid.mobile.ui.threads

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadFilter
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.activeThreads
import app.braid.mobile.domain.thread.canChangeSituation
import app.braid.mobile.domain.thread.filterThreads
import app.braid.mobile.domain.thread.isThreadRunning
import app.braid.mobile.domain.thread.swipeTarget
import app.braid.mobile.domain.thread.threadFacetDefs
import app.braid.mobile.domain.time.AppClock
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
    ) : ThreadsUiState {
        /** O nome do projeto por id: a busca e as fichas da gaveta olham por ele. */
        val projectNames: Map<String, String> get() = projects.mapValues { it.value.name }

        /** As threads da faixa Em andamento, de qualquer tipo; sem nenhuma ativa, a faixa não aparece. O filtro não a estreita. */
        val inProgress: List<Thread> get() = activeThreads(threads)

        /** Há busca ou ficha escolhida na gaveta. */
        val filtering: Boolean get() = filter.active

        /** As threads que a lista reparte em grupos: todas, ou as que passam na busca e nas fichas. */
        val shown: List<Thread> get() = if (filtering) filterThreads(threads, filter, projectNames) else threads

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
        private val projects: ProjectRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow<ThreadsUiState>(ThreadsUiState.Loading)
        val state: StateFlow<ThreadsUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope)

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

        /**
         * O gesto sobre a linha: para a direita, Finalizar (em Finalizadas, volta a Aguardando revisão); para a esquerda, Reservar
         * (em Reservadas, volta a Aguardando revisão). A rotina e a agendada de uma vez não deslizam: nada acontece.
         */
        fun swipe(
            threadId: String,
            direction: SwipeDirection,
        ) {
            val content = mutableState.value as? ThreadsUiState.Content ?: return
            val thread = content.threads.firstOrNull { it.id == threadId } ?: return
            swipeTarget(thread, direction)?.let { choose(threadId, it) }
        }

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
            if (value && left && mutableState.value is ThreadsUiState.Content) viewModelScope.launch { refreshQuietly() }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(
                active = { visible && (mutableState.value as? ThreadsUiState.Content)?.threads?.any(::isThreadRunning) == true },
            ) { refreshQuietly() }
        }

        /** Relê a primeira página e a põe na frente das que já estavam; o que a pessoa já carregou além dela fica. */
        private suspend fun refreshQuietly() {
            val page = readFirst() ?: return
            updateContent {
                val fresh = page.items.map(Thread::id).toSet()
                val extended = it.threads.size > THREADS_PAGE_SIZE
                val rest = if (extended) it.threads.filterNot { thread -> thread.id in fresh } else emptyList()
                it.copy(threads = page.items + rest, nextCursor = if (extended) it.nextCursor else page.nextCursor, now = clock.now())
            }
        }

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
