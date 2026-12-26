package app.braid.mobile.ui.agentruns

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunNotFoundException
import app.braid.mobile.domain.agentrun.AgentRunRepository
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.domain.agentrun.RunLog
import app.braid.mobile.domain.agentrun.runSituationOf
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.ui.externalwrite.ExternalWritesController
import app.braid.mobile.ui.externalwrite.ExternalWritesState
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

const val RUN_LOADING_TEXT = "Carregando execução…"
const val RUN_NOT_FOUND_TEXT = "Execução não encontrada."
const val RUN_LOAD_FAILED_TEXT = "Não foi possível carregar a execução. Tente novamente."
const val RUN_PULL_FAILED_TEXT = "Não foi possível atualizar a execução. Tente novamente."

sealed interface AgentRunDetailUiState {
    data object Loading : AgentRunDetailUiState

    /** A execução não existe ou é de outro usuário (o mesmo 404). */
    data object Missing : AgentRunDetailUiState

    data object Failed : AgentRunDetailUiState

    data class Content(
        val detail: AgentRunDetail,
        /** O instante da leitura: "Criada hoje, 09:00" conta dele. */
        val now: Instant,
        val refreshing: Boolean = false,
        /** O puxar em que a leitura falhou, com o que estava na tela mantido. */
        val pullNotice: String? = null,
        /** A gravação da situação em curso: o seletor fica desligado até ela voltar, e a releitura espera. */
        val savingSituation: Boolean = false,
        /** A situação que o servidor recusou, com a anterior de volta na tela. */
        val situationNotice: String? = null,
        /** O log da execução, lido para o aviso do computador e o atalho da tela. */
        val conversation: RunConversation = RunConversation.Empty,
    ) : AgentRunDetailUiState
}

/**
 * A execução de agente aberta pelo id (S31b, spec 346), por `GET /api/agent-runs/{runId}`. Enquanto ela está na fila ou em
 * andamento e a tela à vista, se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS], em silêncio; o corpo próprio de cada
 * tipo (o deploy, a agendada) é de quem o desenha.
 */
@HiltViewModel
class AgentRunDetailViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val runs: AgentRunRepository,
        private val clock: AppClock,
        private val runLog: RunLog = RunLog.None,
        externalWrites: ExternalWriteRepository = ExternalWriteRepository.None,
    ) : ViewModel() {
        private val runId: String = checkNotNull(savedState["runId"]) { "A execução abre com o id dela" }
        private val mutableState = MutableStateFlow<AgentRunDetailUiState>(AgentRunDetailUiState.Loading)
        val state: StateFlow<AgentRunDetailUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope)

        private val controller = ExternalWritesController(externalWrites, viewModelScope, visible = false)

        /** Os pedidos de aprovação desta execução (ADR 0095): decide-se aqui ou na conversa. */
        val writes: StateFlow<ExternalWritesState> = controller.state

        fun decideExternalWrite(
            requestId: String,
            decision: ExternalWriteDecision,
        ) = controller.decide(requestId, decision)

        fun dismissExternalWriteWarning(requestId: String) = controller.dismissWarning(requestId)

        fun reloadExternalWrites() = controller.reload()

        /** Relidos quando o status da execução muda; a falha ao ler só aparece na que espera a pessoa. */
        private fun showWrites() {
            val status = (mutableState.value as? AgentRunDetailUiState.Content)?.detail?.run?.status ?: return
            controller.show(ExternalWriteFilter.Run(runId), status.name, expect = status == AgentRunStatus.AwaitingUser)
        }

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = AgentRunDetailUiState.Loading
            viewModelScope.launch {
                mutableState.value =
                    try {
                        AgentRunDetailUiState.Content(runs.get(runId), clock.now())
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: AgentRunNotFoundException) {
                        AgentRunDetailUiState.Missing
                    } catch (_: Exception) {
                        AgentRunDetailUiState.Failed
                    }
                showWrites()
                syncPolling()
                readLog()
            }
        }

        /** O que o log diz a mais; sem ele a execução continua na tela como está. */
        private suspend fun readLog() {
            val from = (mutableState.value as? AgentRunDetailUiState.Content)?.conversation ?: return
            val read =
                try {
                    runLog.read(runId, from)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    return
                }
            updateContent { if (read.cursor < it.conversation.cursor) it else it.copy(conversation = read) }
        }

        /** O puxar para recarregar: relê sem o esqueleto; a falha mantém a tela e avisa, e 404 vira "não encontrada". */
        fun pull() {
            val content = mutableState.value as? AgentRunDetailUiState.Content ?: return
            if (content.refreshing || content.savingSituation) return
            updateContent { it.copy(refreshing = true) }
            controller.reload()
            viewModelScope.launch {
                try {
                    val read = attempt()
                    if (read.exceptionOrNull() is AgentRunNotFoundException) {
                        mutableState.value = AgentRunDetailUiState.Missing
                        return@launch
                    }
                    val loaded = read.getOrNull()
                    updateContent {
                        it.copy(
                            detail = loaded ?: it.detail,
                            now = if (loaded != null) clock.now() else it.now,
                            pullNotice = if (loaded != null) null else RUN_PULL_FAILED_TEXT,
                        )
                    }
                    showWrites()
                    syncPolling()
                    readLog()
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /**
         * Decide a situação da thread da execução (Para revisar, Reservadas, Revisadas). A tela já mostra a escolha; a recusa do
         * servidor a desfaz e avisa. Não grava a que já está, nem em execução que anda ou é registro automático (o seletor nem
         * aparece nelas). A resposta do servidor só confirma a situação: o status e o projeto da tela não mudam com ela.
         */
        fun chooseSituation(situation: TaskSituation) {
            val content = mutableState.value as? AgentRunDetailUiState.Content ?: return
            val run = content.detail.run
            if (content.savingSituation || runSituationOf(run).let { it == null || it == situation }) return
            updateContent {
                it.copy(detail = it.detail.withSituation(situation), savingSituation = true, situationNotice = null)
            }
            viewModelScope.launch {
                try {
                    val saved = runs.setSituation(runId, situation)
                    showSituation(saved.meta.situation ?: situation)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    showSituation(run.meta.situation, SITUATION_FAILED_TEXT)
                } finally {
                    updateContent { it.copy(savingSituation = false) }
                }
            }
        }

        private fun showSituation(
            situation: TaskSituation?,
            notice: String? = null,
        ) = updateContent { it.copy(detail = it.detail.withSituation(situation), situationNotice = notice) }

        private fun AgentRunDetail.withSituation(situation: TaskSituation?) =
            copy(run = run.copy(meta = run.meta.copy(situation = situation)))

        /** A tela está à vista ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            controller.setVisible(value)
            // A decisão pode ter sido tomada na conversa ou em outro aparelho: voltar à tela relê os pedidos.
            if (!value) left = true
            if (value && left) {
                left = false
                controller.reload()
            }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(
                active = {
                    visible &&
                        (mutableState.value as? AgentRunDetailUiState.Content)
                            ?.detail
                            ?.run
                            ?.status
                            ?.active == true
                },
            ) {
                attempt().getOrNull()?.let { detail -> updateContent { it.copy(detail = detail, now = clock.now()) } }
                showWrites()
                readLog()
            }
        }

        private suspend fun attempt(): Result<AgentRunDetail> =
            try {
                Result.success(runs.get(runId))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Result.failure(failure)
            }

        private fun updateContent(transform: (AgentRunDetailUiState.Content) -> AgentRunDetailUiState.Content) {
            mutableState.update { (it as? AgentRunDetailUiState.Content)?.let(transform) ?: it }
        }
    }
