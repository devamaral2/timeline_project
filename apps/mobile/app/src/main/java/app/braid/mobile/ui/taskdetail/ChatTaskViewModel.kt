package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AgentRequestRepository
import app.braid.mobile.domain.request.RequestNotFoundException
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.isOpenAgentStatus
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

const val CONVERSATION_NOT_FOUND_TEXT = "Conversa não encontrada."
const val CONVERSATION_LOAD_FAILED_TEXT = "Não foi possível carregar a conversa. Tente novamente."
const val CONVERSATION_PULL_FAILED_TEXT = "Não foi possível atualizar a conversa. Tente novamente."

sealed interface ChatTaskUiState {
    data object Loading : ChatTaskUiState

    /** Não existe, é de outro usuário (404 e 403) ou o id é de um pedido que não é conversa. */
    data class Missing(
        val message: String,
    ) : ChatTaskUiState

    data class Failed(
        val message: String,
    ) : ChatTaskUiState

    data class Content(
        /** A conversa, como `GET /api/requests/{id}` a devolve: o título, o projeto, os turnos e a situação saem dela, nunca de uma tarefa. */
        val request: AgentRequest,
        /** O instante da leitura: o "há 12 min" da prévia sai dele. */
        val now: Instant,
        /** Quantas gravações de situação estão em curso: a mudança já está na tela e a API ainda não respondeu. */
        val situationSaves: Int = 0,
        /** A gravação da situação falhou e a tela voltou ao que era; some na próxima escolha. */
        val situationError: String? = null,
        /** Um puxar para recarregar está em curso: o indicador gira; a releitura a cada 3 s não acende isto. */
        val refreshing: Boolean = false,
        /** O aviso do puxar que falhou, com o que estava na tela mantido; só o puxar o acende e o apaga. */
        val pullNotice: String? = null,
    ) : ChatTaskUiState {
        val savingSituation: Boolean get() = situationSaves > 0

        /** A conversa com o Claude Code da máquina de origem (ADR 0032): o app só a lê. */
        val local: Boolean get() = request.route == RequestRoute.Local

        /** A conversa do Hermes: o chat que "Continuar de onde parou" abre desenha o robô. */
        val hermes: Boolean get() = request.route == RequestRoute.Hermes
    }
}

/**
 * O resumo da conversa do assistente (par do `ChatTaskDetailView` do web): lê só `GET /api/requests/{id}`, com o id da conversa
 * (S31a, spec 346: depois do corte esse id não é de nenhuma tarefa), grava a situação por `PUT /api/requests/{id}/skip-review` e se
 * relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS] enquanto um turno está aberto e a tela à vista. O argumento da
 * rota é `conversationId`; o `taskId` do detalhe de tarefa vale o mesmo, porque uma conversa antiga tem a tarefa de mesmo id.
 */
@HiltViewModel
class ChatTaskViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val requests: AgentRequestRepository,
        private val chat: ChatRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val conversationId: String =
            checkNotNull(savedState.get<String>("conversationId") ?: savedState.get<String>("taskId")) {
                "O resumo abre com o id da conversa"
            }
        private val mutableState = MutableStateFlow<ChatTaskUiState>(ChatTaskUiState.Loading)
        val state: StateFlow<ChatTaskUiState> = mutableState.asStateFlow()
        private var visible = false
        private val polling = PollingLoop(viewModelScope)

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ChatTaskUiState.Loading
            viewModelScope.launch {
                mutableState.value =
                    try {
                        val read = requests.request(conversationId)
                        if (read.kind ==
                            TaskKind.Chat
                        ) {
                            ChatTaskUiState.Content(read, clock.now())
                        } else {
                            ChatTaskUiState.Missing(CONVERSATION_NOT_FOUND_TEXT)
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (missing: RequestNotFoundException) {
                        ChatTaskUiState.Missing(CONVERSATION_NOT_FOUND_TEXT)
                    } catch (failure: Exception) {
                        ChatTaskUiState.Failed(CONVERSATION_LOAD_FAILED_TEXT)
                    }
                syncPolling()
            }
        }

        /**
         * O puxar para recarregar: relê a conversa sem o esqueleto. Que ela "não existe mais" (404 e 403) vira "Conversa não
         * encontrada."; qualquer outra falha mantém a tela e acende [ChatTaskUiState.Content.pullNotice]. Não faz nada com outro
         * puxar em curso nem antes da conversa lida.
         */
        fun pull() {
            val content = current() ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = requests.request(conversationId)
                    updateContent { it.copy(request = read, now = clock.now(), pullNotice = null) }
                    syncPolling()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: RequestNotFoundException) {
                    mutableState.value = ChatTaskUiState.Missing(CONVERSATION_NOT_FOUND_TEXT)
                } catch (failure: Exception) {
                    updateContent { it.copy(pullNotice = CONVERSATION_PULL_FAILED_TEXT) }
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** A tela está à vista (resumida) ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
        }

        /**
         * Muda a situação da conversa que terminou: aparece na hora e é gravada pela escolha de revisão (a mesma do chat); se a
         * gravação falha, volta ao que era e a tela avisa. Conversa sem situação (turno aberto) ou a mesma situação não gravam nada.
         */
        fun chooseSituation(situation: TaskSituation) {
            val before = current()?.request?.situation ?: return
            if (situation == TaskSituation.Unknown || situation == before) return
            updateContent {
                it.copy(
                    request = it.request.copy(situation = situation),
                    situationSaves = it.situationSaves + 1,
                    situationError = null,
                )
            }
            viewModelScope.launch {
                try {
                    chat.setReviewChoice(conversationId, situation)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // Só desfaz se a tela ainda mostra a escolha que falhou: uma escolha mais nova não é apagada por esta.
                    updateContent {
                        it.copy(
                            request = if (it.request.situation == situation) it.request.copy(situation = before) else it.request,
                            situationError = SITUATION_FAILED_TEXT,
                        )
                    }
                } finally {
                    updateContent { it.copy(situationSaves = it.situationSaves - 1) }
                }
            }
        }

        private fun syncPolling() {
            polling.sync(active = { visible && current()?.let { isOpenAgentStatus(it.request.status) } == true }) { tick() }
        }

        /** Uma batida: relê a conversa; a falha mantém o que está na tela e a próxima batida tenta de novo. */
        private suspend fun tick() {
            val read =
                try {
                    requests.request(conversationId)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    return
                }
            updateContent { it.copy(request = read, now = clock.now()) }
        }

        private fun current(): ChatTaskUiState.Content? = mutableState.value as? ChatTaskUiState.Content

        private fun updateContent(transform: (ChatTaskUiState.Content) -> ChatTaskUiState.Content) {
            mutableState.update { (it as? ChatTaskUiState.Content)?.let(transform) ?: it }
        }
    }
