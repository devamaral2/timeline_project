package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunRepository
import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.domain.agentrun.readConversation
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadNotFoundException
import app.braid.mobile.domain.thread.ThreadRepository
import app.braid.mobile.domain.thread.blockNumber
import app.braid.mobile.domain.thread.conversationStart
import app.braid.mobile.domain.thread.isThreadRunning
import app.braid.mobile.domain.thread.opensReading
import app.braid.mobile.domain.thread.threadKindLabel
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

const val THREAD_CONVERSATION_LOADING_TEXT = "Carregando conversa…"
const val THREAD_CONVERSATION_OPENING_CHAT_TEXT = "Abrindo a conversa no chat…"
const val THREAD_CONVERSATION_FAILED_TEXT = "Não foi possível carregar a conversa. Tente novamente."
const val THREAD_CONVERSATION_PULL_FAILED_TEXT = "Não foi possível atualizar a conversa. Tente novamente."
const val RUN_CONVERSATION_LOADING_TEXT = "Carregando conversa…"
const val RUN_CONVERSATION_FAILED_TEXT = "Não foi possível carregar a conversa desta execução."
const val RUN_CONVERSATION_EMPTY_TEXT = "Sem resposta textual registrada."

/** A conversa de uma execução: ainda lendo o log, falhou, ou lida (até onde o log vai). */
sealed interface RunConversationState {
    data object Loading : RunConversationState

    data object Failed : RunConversationState

    /** [settled]: a execução tinha terminado quando a leitura começou, então o log não muda mais. */
    data class Loaded(
        val conversation: RunConversation,
        val settled: Boolean,
    ) : RunConversationState
}

/** Um bloco da leitura: "Execução #[number]" com a conversa dela; [target] é o que a âncora pediu. */
data class ConversationBlock(
    val run: AgentRun,
    val number: Int,
    val conversation: RunConversationState,
    val target: Boolean,
)

sealed interface ThreadConversationUiState {
    data object Loading : ThreadConversationUiState

    data object Missing : ThreadConversationUiState

    data object Failed : ThreadConversationUiState

    /**
     * A thread de chat nunca abre a leitura: a tela abre o chat com a conversa dela, no turno da execução [runId] (a âncora, se
     * houver) e, no "Responder", com o [focus] no campo de mensagem.
     */
    data class OpensChat(
        val threadId: String,
        val runId: String? = null,
        val focus: Boolean = false,
    ) : ThreadConversationUiState

    data class Content(
        val detail: ThreadDetail,
        val now: Instant,
        /** Quantas páginas da janela estão abertas: a primeira tem as execuções mais novas. */
        val pages: Int = 1,
        /** A execução que a âncora pediu, ou nula. */
        val target: String? = null,
        val conversations: Map<String, RunConversationState> = emptyMap(),
        val refreshing: Boolean = false,
        val notice: String? = null,
    ) : ThreadConversationUiState {
        private val targetIndexInRuns: Int? = target?.let { id -> detail.runs.indexOfFirst { it.id == id }.takeIf { it >= 0 } }

        /** O índice da primeira execução mostrada: a janela sempre alcança a âncora. */
        val start: Int = conversationStart(detail.runs.size, pages, targetIndexInRuns)

        val hasEarlier: Boolean = start > 0

        val kindLabel: String = threadKindLabel(detail.thread.kind, detail.runs.map { it.kind }, detail.thread.local)

        val blocks: List<ConversationBlock> =
            detail.runs.drop(start).mapIndexed { offset, run ->
                ConversationBlock(
                    run = run,
                    number = blockNumber(detail.thread.runCount, detail.runs.size, start + offset),
                    conversation = conversations[run.id] ?: RunConversationState.Loading,
                    target = run.id == target,
                )
            }

        /** A posição do bloco da âncora na lista mostrada; nula sem âncora ou com uma execução que a thread não traz. */
        val targetIndex: Int? = blocks.indexOfFirst { it.target }.takeIf { it >= 0 }
    }
}

/**
 * A conversa de leitura de uma thread que não é chat (spec 364, D2), por `GET /api/threads/{threadId}` e, de cada execução
 * mostrada, o log em `GET /api/agent-runs/{runId}/updates`. Sem campo de resposta. A janela mostra as dez execuções mais novas
 * ([showEarlier] abre mais dez) e sempre até a execução da âncora (`runId` da rota). Enquanto a última execução anda e a tela
 * está à vista, a thread e o log das execuções abertas se relêem a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS].
 */
@HiltViewModel
class ThreadConversationViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val threads: ThreadRepository,
        private val runs: AgentRunRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val threadId: String = checkNotNull(savedState["threadId"]) { "A conversa abre com o id da thread" }
        private val target: String? = savedState["runId"]

        /** "Responder": o chat abre com o foco no campo de mensagem. */
        private val reply: Boolean = savedState["reply"] ?: false
        private val mutableState = MutableStateFlow<ThreadConversationUiState>(ThreadConversationUiState.Loading)
        val state: StateFlow<ThreadConversationUiState> = mutableState.asStateFlow()

        private var visible = false
        private val polling = PollingLoop(viewModelScope)
        private val reading = mutableSetOf<String>()

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ThreadConversationUiState.Loading
            viewModelScope.launch {
                mutableState.value =
                    try {
                        val detail = threads.get(threadId)
                        if (opensReading(detail.thread.kind)) {
                            ThreadConversationUiState.Content(detail, clock.now(), target = target)
                        } else {
                            ThreadConversationUiState.OpensChat(detail.thread.id, runId = target, focus = reply)
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: ThreadNotFoundException) {
                        ThreadConversationUiState.Missing
                    } catch (_: Exception) {
                        ThreadConversationUiState.Failed
                    }
                readShown(retryFailed = false)
                syncPolling()
            }
        }

        /** "Mostrar anteriores": abre mais uma página de execuções e lê as conversas que entraram. */
        fun showEarlier() {
            updateContent { it.copy(pages = it.pages + 1) }
            readShown(retryFailed = false)
        }

        fun pull() {
            val content = mutableState.value as? ThreadConversationUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = attempt()
                    if (read.exceptionOrNull() is ThreadNotFoundException) {
                        mutableState.value = ThreadConversationUiState.Missing
                        return@launch
                    }
                    val loaded = read.getOrNull()
                    updateContent {
                        it.copy(
                            detail = loaded ?: it.detail,
                            now = if (loaded != null) clock.now() else it.now,
                            notice = if (loaded != null) null else THREAD_CONVERSATION_PULL_FAILED_TEXT,
                        )
                    }
                    readShown(retryFailed = true)
                    syncPolling()
                } finally {
                    updateContent { it.copy(refreshing = false) }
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
                        (mutableState.value as? ThreadConversationUiState.Content)?.detail?.thread?.let(::isThreadRunning) == true
                },
            ) {
                attempt().getOrNull()?.let { detail ->
                    updateContent { it.copy(detail = detail, now = clock.now()) }
                    readShown(retryFailed = false)
                }
            }
        }

        /**
         * Lê o log das execuções mostradas que ainda não foram lidas, e relê, do cursor, as que foram lidas com a execução
         * andando. [retryFailed] também tenta de novo as que falharam.
         */
        private fun readShown(retryFailed: Boolean) {
            val content = mutableState.value as? ThreadConversationUiState.Content ?: return
            content.blocks.forEach { block ->
                when (val conversation = block.conversation) {
                    RunConversationState.Loading -> read(block.run, RunConversation.Empty)
                    RunConversationState.Failed -> if (retryFailed) read(block.run, RunConversation.Empty)
                    is RunConversationState.Loaded -> if (!conversation.settled) read(block.run, conversation.conversation)
                }
            }
        }

        private fun read(
            run: AgentRun,
            from: RunConversation,
        ) {
            if (!reading.add(run.id)) return
            viewModelScope.launch {
                try {
                    val conversation = runs.readConversation(run.id, from)
                    updateContent {
                        it.copy(
                            conversations =
                                it.conversations + (run.id to RunConversationState.Loaded(conversation, settled = !run.status.active)),
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // A que já tinha o que mostrar o mantém; a releitura seguinte tenta de novo.
                    updateContent {
                        if (it.conversations[run.id] is RunConversationState.Loaded) {
                            it
                        } else {
                            it.copy(
                                conversations =
                                    it.conversations + (run.id to RunConversationState.Failed),
                            )
                        }
                    }
                } finally {
                    reading.remove(run.id)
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

        private fun updateContent(transform: (ThreadConversationUiState.Content) -> ThreadConversationUiState.Content) {
            mutableState.update { (it as? ThreadConversationUiState.Content)?.let(transform) ?: it }
        }
    }
