package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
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
import app.braid.mobile.ui.externalwrite.PendingApprovals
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

const val THREAD_LOADING_TEXT = "Carregando thread…"
const val THREAD_NOT_FOUND_TEXT = "Thread não encontrada."
const val THREAD_LOAD_FAILED_TEXT = "Não foi possível carregar a thread. Tente novamente."
const val THREAD_PULL_FAILED_TEXT = "Não foi possível atualizar a thread. Tente novamente."
const val THREAD_ID_COPIED_PREFIX = "ID copiado: "
const val ROUTINE_CANCEL_FAILED_TEXT = "Não foi possível cancelar a rotina. Tente de novo."

sealed interface ThreadDetailUiState {
    data object Loading : ThreadDetailUiState

    /** A thread não existe ou é de outro usuário (o mesmo 404). */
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
        /** O "Ativar" está em voo, e por que a última tentativa não passou. */
        val activating: Boolean = false,
        val activationError: String? = null,
        /** Quantos pedidos de aprovação esperam a pessoa, pela execução. */
        val approvals: Map<String, Int> = emptyMap(),
    ) : ThreadDetailUiState {
        /** A tarefa agendada desta thread só roda depois de ativada. */
        val awaitingActivation: Boolean get() = detail.thread.awaitingActivation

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
        writes: ExternalWriteRepository = ExternalWriteRepository.None,
    ) : ViewModel() {
        private val threadId: String = checkNotNull(savedState["threadId"]) { "A thread abre com o id dela" }
        private val mutableState = MutableStateFlow<ThreadDetailUiState>(ThreadDetailUiState.Loading)
        val state: StateFlow<ThreadDetailUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope)
        private val approvals =
            PendingApprovals(writes, viewModelScope, { it.runId }) { waiting -> updateContent { it.copy(approvals = waiting) } }

        // Cada leitura leva um número ao começar; uma escrita aceita (cancelar a rotina, decidir a situação) leva o seguinte e vira o
        // piso: a leitura que começou antes dele nunca substitui o que a escrita deixou, mesmo chegando depois.
        private var issued = 0L
        private var accepted = 0L

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ThreadDetailUiState.Loading
            val generation = ++issued
            viewModelScope.launch {
                mutableState.value =
                    try {
                        val detail = threads.get(threadId)
                        accepted = maxOf(accepted, generation)
                        ThreadDetailUiState.Content(detail, projectOf(detail), clock.now())
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: ThreadNotFoundException) {
                        ThreadDetailUiState.Missing
                    } catch (_: Exception) {
                        ThreadDetailUiState.Failed
                    }
                readApprovals()
                syncPolling()
            }
        }

        fun pull() {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    when (reread()) {
                        Reread.Failed -> updateContent { it.copy(notice = THREAD_PULL_FAILED_TEXT) }
                        Reread.Applied -> updateContent { it.copy(notice = null) }
                        Reread.Dropped -> Unit
                    }
                    readApprovals()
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
                    // O servidor aceitou: a thread já está em Finalizadas, sem agendamento, e é assim que a tela fica mesmo que a
                    // releitura falhe ou que uma leitura mais velha ainda esteja a caminho. A releitura só completa os dados.
                    accepted = ++issued
                    updateContent {
                        it.copy(detail = it.detail.finishedByCancel(), now = clock.now(), confirmingCancel = false)
                    }
                    reread()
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

        /** "Ativar": aceito, a thread deixa de aguardar na hora e se relê, que é quem traz o próximo disparo. */
        fun activate() {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (!content.awaitingActivation || content.activating) return
            updateContent { it.copy(activating = true, activationError = null, notice = null, info = null) }
            viewModelScope.launch {
                val activation = scheduledTasks.activation(threadId)
                if (activation.activated) {
                    accepted = ++issued
                    updateContent { it.copy(detail = it.detail.activated()) }
                    reread()
                    syncPolling()
                }
                updateContent { it.copy(activating = false, activationError = activation.failure) }
            }
        }

        private fun ThreadDetail.activated() = copy(thread = thread.activated(), schedule = schedule?.copy(awaitingActivation = false))

        /**
         * Decide a thread pelo seletor da situação. Escolher a que a thread já tem não grava nada, e a thread com agendamento em pé
         * não tem seletor (o servidor responderia 409). A tela já mostra a decisão; a recusa do servidor a desfaz e avisa.
         */
        fun choose(situation: ThreadSituation) {
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return
            if (content.saving) return
            if (!canChangeSituation(content.detail.thread) || content.detail.thread.situation == situation) return
            val before = content.detail
            accepted = ++issued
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
                    accepted = ++issued
                    updateContent { it.copy(detail = saved, now = clock.now()) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    accepted = ++issued
                    updateContent { it.copy(detail = before, notice = SITUATION_FAILED_TEXT) }
                } finally {
                    updateContent { it.copy(saving = false) }
                }
            }
        }

        /**
         * A tela está à vista ou não: a releitura só anda com ela à vista. Voltar a ela relê a thread (a edição da rotina, aberta por
         * cima, pode ter mudado o título, a agenda e o projeto), sem trocar a tela por "Carregando".
         */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && mutableState.value is ThreadDetailUiState.Content) {
                left = false
                viewModelScope.launch {
                    reread()
                    readApprovals()
                    syncPolling()
                }
            }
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
                reread()
            }
        }

        private fun readApprovals() {
            (mutableState.value as? ThreadDetailUiState.Content)?.let { approvals.read(it.approvalsKey()) }
        }

        private fun ThreadDetailUiState.Content.approvalsKey(): String = detail.runs.joinToString { "${it.id}:${it.status}" }

        private enum class Reread { Applied, Dropped, Failed }

        /**
         * Relê a thread e a mostra, com o projeto do `projectId` que veio (a rotina pode ter mudado de projeto). Uma leitura mais
         * velha que uma escrita aceita, ou que outra leitura já mostrada, é descartada: nunca desfaz o que veio depois dela.
         */
        private suspend fun reread(): Reread {
            val generation = ++issued
            val read = attempt()
            if (read.exceptionOrNull() is ThreadNotFoundException) {
                if (generation <= accepted) return Reread.Dropped
                accepted = generation
                mutableState.value = ThreadDetailUiState.Missing
                return Reread.Applied
            }
            val loaded = read.getOrNull() ?: return Reread.Failed
            if (generation <= accepted) return Reread.Dropped
            val project = projectFor(loaded)
            // A decisão em curso tem a tela dela: a leitura não a atropela.
            val content = mutableState.value as? ThreadDetailUiState.Content ?: return Reread.Dropped
            if (generation <= accepted || content.saving) return Reread.Dropped
            accepted = generation
            updateContent { it.copy(detail = loaded, project = project, now = clock.now()) }
            (mutableState.value as? ThreadDetailUiState.Content)?.let { approvals.readIfChanged(it.approvalsKey()) }
            return Reread.Applied
        }

        // O projeto já resolvido serve enquanto o `projectId` é o mesmo; só mudando (ou nunca resolvido) a lista é lida de novo.
        private suspend fun projectFor(detail: ThreadDetail): Project? {
            val current = (mutableState.value as? ThreadDetailUiState.Content)?.project
            return current?.takeIf { it.id == detail.thread.projectId } ?: projectOf(detail)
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
