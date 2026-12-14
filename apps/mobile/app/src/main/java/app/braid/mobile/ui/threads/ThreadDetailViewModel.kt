package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadNotFoundException
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.canChangeSituation
import app.braid.mobile.domain.thread.isScheduled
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
const val THREAD_ID_COPIED_PREFIX = "ID copiado: "
const val ROUTINE_CANCEL_FAILED_TEXT = "Não foi possível cancelar a rotina. Tente de novo."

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
        /** O aviso que não é erro: o id copiado pelo menu da barra. */
        val info: String? = null,
        /** A confirmação "Cancelar a rotina?" aberta. */
        val confirmingCancel: Boolean = false,
        /** O cancelamento em curso: os botões da confirmação ficam desligados. */
        val cancelling: Boolean = false,
    ) : ThreadDetailUiState {
        /** A thread tem agendamento em pé: no lugar do seletor da situação vai a marca "Rotina", e há "Cancelar rotina". */
        val cancellable: Boolean get() = isScheduled(detail.thread)
    }
}

/**
 * A thread aberta pelo id (ADR 0045), por `GET /api/threads/{threadId}`, com a situação no seletor do status da tarefa (Aguardar
 * revisão, Reservar, Finalizar, Sem marcação) por `PUT /api/threads/{threadId}/situation`. A decisão vale na hora na tela e volta ao que era se o servidor a
 * recusa. Com a última execução andando e a tela à vista, a thread se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS].
 */
@HiltViewModel
class ThreadDetailViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val threads: ThreadRepository,
        private val scheduledTasks: ScheduledTaskRepository,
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

        /** O id da thread foi para a área de transferência (o "Copiar ID da thread" do menu da barra): a tela o diz. */
        fun idCopied() {
            updateContent { it.copy(info = "$THREAD_ID_COPIED_PREFIX$threadId") }
        }

        /** "Cancelar rotina": abre a confirmação. Só a thread com agendamento em pé a tem. */
        fun askCancel() {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (!content.cancellable || content.cancelling) return
            updateContent { it.copy(confirmingCancel = true, notice = null, info = null) }
        }

        /** "Manter rotina": fecha a confirmação sem cancelar. */
        fun dismissCancel() = updateContent { if (it.cancelling) it else it.copy(confirmingCancel = false) }

        /**
         * "Cancelar rotina" da confirmação (`DELETE /api/requests/scheduled/{id}`, o id da tarefa é o da thread): o agendamento
         * deixa de disparar e a thread vai para Finalizadas, com as execuções. Depois a thread se relê, que é quem diz como ficou;
         * a recusa deixa tudo como estava e avisa.
         */
        fun confirmCancel() {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (!content.cancellable || content.cancelling) return
            updateContent { it.copy(cancelling = true, notice = null, info = null) }
            viewModelScope.launch {
                try {
                    scheduledTasks.delete(threadId)
                    val read = attempt()
                    if (read.exceptionOrNull() is ThreadNotFoundException) {
                        mutableState.value = ThreadDetailUiState.Missing
                        return@launch
                    }
                    updateContent {
                        val loaded = read.getOrNull()
                        it.copy(
                            detail = loaded ?: it.detail.finishedByCancel(),
                            now = clock.now(),
                            confirmingCancel = false,
                        )
                    }
                    syncPolling()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    updateContent { it.copy(confirmingCancel = false, notice = ROUTINE_CANCEL_FAILED_TEXT) }
                } finally {
                    updateContent { it.copy(cancelling = false) }
                }
            }
        }

        /** O que o cancelamento deixa quando a releitura falha: a thread em Finalizadas, sem agendamento. */
        private fun ThreadDetail.finishedByCancel() =
            copy(thread = thread.copy(situation = ThreadSituation.Finished, schedule = null), schedule = null)

        /**
         * Decide a thread pelo seletor da situação. Escolher a que a thread já tem não grava nada, e a thread com agendamento em pé
         * não tem seletor (o servidor responderia 409). A tela já mostra a decisão; a recusa do servidor a desfaz e avisa.
         */
        fun choose(situation: ThreadSituation) {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (content.saving) return
            if (!canChangeSituation(content.detail.thread) || content.detail.thread.situation == situation) return
            val before = content.detail
            updateContent {
                it.copy(
                    detail = it.detail.copy(thread = it.detail.thread.copy(situation = situation)),
                    saving = true,
                    notice = null,
                    info = null,
                )
            }
            viewModelScope.launch {
                try {
                    val saved = threads.setSituation(threadId, situation)
                    updateContent { it.copy(detail = saved, now = clock.now()) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    updateContent { it.copy(detail = before, notice = SITUATION_FAILED_TEXT) }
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
