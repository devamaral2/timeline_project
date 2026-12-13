package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadNotFoundException
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.isThreadRunning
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

const val THREAD_LOADING_TEXT = "Carregando thread…"
const val THREAD_NOT_FOUND_TEXT = "Thread não encontrada."
const val THREAD_LOAD_FAILED_TEXT = "Não foi possível carregar a thread. Tente novamente."
const val THREAD_PULL_FAILED_TEXT = "Não foi possível atualizar a thread. Tente novamente."
const val THREAD_SITUATION_FAILED_TEXT = "Não foi possível guardar a decisão. Tente de novo."

sealed interface ThreadDetailUiState {
    data object Loading : ThreadDetailUiState

    /** 404 e 403: a thread não existe ou é de outro usuário. */
    data object Missing : ThreadDetailUiState

    data object Failed : ThreadDetailUiState

    data class Content(
        val detail: ThreadDetail,
        val project: Project?,
        val now: Instant,
        val refreshing: Boolean = false,
        /** A gravação da decisão em curso: os controles ficam desligados até ela voltar. */
        val saving: Boolean = false,
        val notice: String? = null,
    ) : ThreadDetailUiState
}

/**
 * A thread aberta pelo id (ADR 0045), por `GET /api/threads/{threadId}`, com os controles de decisão (Aguardar revisão, Reservar,
 * Finalizar, Limpar) por `PUT /api/threads/{threadId}/situation`. A decisão vale na hora na tela e volta ao que era se o servidor a
 * recusa. Com a última execução andando e a tela à vista, a thread se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS].
 */
@HiltViewModel
class ThreadDetailViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val threads: ThreadRepository,
        private val projects: ProjectRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val threadId: String = checkNotNull(savedState["threadId"]) { "A thread abre com o id dela" }
        private val mutableState = MutableStateFlow<ThreadDetailUiState>(ThreadDetailUiState.Loading)
        val state: StateFlow<ThreadDetailUiState> = mutableState.asStateFlow()

        private var visible = false
        private val polling = PollingLoop(viewModelScope)

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ThreadDetailUiState.Loading
            viewModelScope.launch {
                mutableState.value =
                    try {
                        val detail = threads.get(threadId)
                        ThreadDetailUiState.Content(detail, projectOf(detail), clock.now())
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: ThreadNotFoundException) {
                        ThreadDetailUiState.Missing
                    } catch (_: Exception) {
                        ThreadDetailUiState.Failed
                    }
                syncPolling()
            }
        }

        fun pull() {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = attempt()
                    if (read.exceptionOrNull() is ThreadNotFoundException) {
                        mutableState.value = ThreadDetailUiState.Missing
                        return@launch
                    }
                    val loaded = read.getOrNull()
                    updateContent {
                        it.copy(
                            detail = loaded ?: it.detail,
                            now = if (loaded != null) clock.now() else it.now,
                            notice = if (loaded != null) null else THREAD_PULL_FAILED_TEXT,
                        )
                    }
                    syncPolling()
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /**
         * Decide a thread, ou a limpa com `null`. A tela já mostra a decisão; a recusa do servidor a desfaz e avisa. Limpar uma
         * rotina a devolve a Rotinas, como o servidor faz.
         */
        fun choose(situation: ThreadSituation?) {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (content.saving) return
            val before = content.detail
            val shown = situation ?: ThreadSituation.Routines.takeIf { before.thread.kind == "routine" }
            updateContent {
                it.copy(
                    detail = it.detail.copy(thread = it.detail.thread.copy(situation = shown)),
                    saving = true,
                    notice = null,
                )
            }
            viewModelScope.launch {
                try {
                    val saved = threads.setSituation(threadId, situation)
                    updateContent { it.copy(detail = saved, now = clock.now()) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    updateContent { it.copy(detail = before, notice = THREAD_SITUATION_FAILED_TEXT) }
                } finally {
                    updateContent { it.copy(saving = false) }
                }
            }
        }

        /** A tela está à vista ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(
                active = {
                    visible &&
                        (mutableState.value as? ThreadDetailUiState.Content)?.detail?.thread?.let(
                            ::isThreadRunning,
                        ) == true
                },
            ) {
                attempt().getOrNull()?.let { detail ->
                    updateContent { if (it.saving) it else it.copy(detail = detail, now = clock.now()) }
                }
            }
        }

        private suspend fun attempt(): Result<ThreadDetail> =
            try {
                Result.success(threads.get(threadId))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Result.failure(failure)
            }

        // O projeto é um dado do cabeçalho: sem a lista de projetos o fato diz "Projeto padrão".
        private suspend fun projectOf(detail: ThreadDetail): Project? =
            try {
                projects.list().firstOrNull { it.id == detail.thread.projectId }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }

        private fun updateContent(transform: (ThreadDetailUiState.Content) -> ThreadDetailUiState.Content) {
            mutableState.update { (it as? ThreadDetailUiState.Content)?.let(transform) ?: it }
        }
    }
