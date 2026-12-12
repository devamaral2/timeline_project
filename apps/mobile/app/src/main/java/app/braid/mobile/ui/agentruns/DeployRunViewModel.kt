package app.braid.mobile.ui.agentruns

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.deploy.DEPLOY_LOG_POLL_MS
import app.braid.mobile.domain.deploy.DeployLogLine
import app.braid.mobile.domain.deploy.DeployLogState
import app.braid.mobile.domain.deploy.DeployRun
import app.braid.mobile.domain.deploy.DeployRunNotFoundException
import app.braid.mobile.domain.deploy.DeployRunRepository
import app.braid.mobile.domain.deploy.DeployStep
import app.braid.mobile.domain.deploy.deployLogLines
import app.braid.mobile.domain.deploy.isDeployRunning
import app.braid.mobile.domain.deploy.keepsReadingDeployLog
import app.braid.mobile.domain.deploy.mergeDeployLog
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.formatTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import javax.inject.Inject
import app.braid.mobile.domain.deploy.openSessionId as pipelineOpenSession
import app.braid.mobile.domain.deploy.selectedStepId as pipelineSelectedStep

const val DEPLOY_LOADING_TEXT = "Carregando execução de deploy…"
const val DEPLOY_NOT_FOUND_TEXT = "Execução de deploy não encontrada."
const val DEPLOY_PULL_FAILED_TEXT = "Não foi possível atualizar o deploy. Tente novamente."
const val DEPLOY_LOAD_FAILED_TEXT = "Não foi possível carregar a execução de deploy. Tente novamente."

/** Qual sessão está aberta: a que o pipeline indica, ou a que a pessoa escolheu (ou nenhuma, se fechou a aberta). */
sealed interface SessionPick {
    /** A pessoa ainda não escolheu: a sessão aberta acompanha o pipeline (a que falhou, senão a que roda). */
    data object Follow : SessionPick

    /** A pessoa fechou todas. */
    data object Closed : SessionPick

    data class Opened(
        val sessionId: String,
    ) : SessionPick
}

/**
 * O log da etapa [stepId] que a tela já leu: o que veio da API (pedaços e deslocamento), as linhas prontas para desenhar, se a
 * primeira leitura já voltou ([loaded]), se a última falhou ([failed], o texto fica) e o que a última leitura disse sobre a
 * etapa rodar ([running]; `null` antes da primeira). Trocar de etapa recomeça de um [DeployLogView] novo.
 */
data class DeployLogView(
    val stepId: String,
    val state: DeployLogState = DeployLogState(),
    val lines: List<DeployLogLine> = emptyList(),
    val loaded: Boolean = false,
    val failed: Boolean = false,
    val running: Boolean? = null,
)

sealed interface DeployRunUiState {
    data object Loading : DeployRunUiState

    /** A execução não existe ou é de outro usuário (404 e 403). */
    data class Missing(
        val message: String,
    ) : DeployRunUiState

    data class Failed(
        val message: String,
    ) : DeployRunUiState

    data class Content(
        val run: DeployRun,
        /** O instante da leitura: as durações das etapas que rodam contam até ele. */
        val now: Instant,
        val sessionPick: SessionPick = SessionPick.Follow,
        /** A etapa que a pessoa escolheu em cada sessão (id da sessão para id da etapa); sem escolha vale a regra do pipeline. */
        val stepPicks: Map<String, String> = emptyMap(),
        /** Um puxar para recarregar está em curso: o indicador gira; a releitura a cada 3 s não acende isto. */
        val refreshing: Boolean = false,
        /** O aviso do puxar em que uma das leituras falhou, com o que estava na tela mantido. */
        val pullNotice: String? = null,
    ) : DeployRunUiState {
        /** A sessão aberta: a que a pessoa escolheu, ou a que falhou, senão a que roda, enquanto ela não escolheu. */
        val openSessionId: String?
            get() =
                when (sessionPick) {
                    SessionPick.Follow -> pipelineOpenSession(run.sessions)
                    SessionPick.Closed -> null
                    is SessionPick.Opened -> sessionPick.sessionId
                }

        /** A etapa escolhida na sessão [sessionId]: a da pessoa, senão a que falhou, a que roda ou a última. O log de uma etapa é lido dela. */
        fun selectedStepId(sessionId: String): String? {
            val session = run.sessions.firstOrNull { it.id == sessionId } ?: return null
            return stepPicks[sessionId]?.takeIf { picked -> session.steps.any { it.id == picked } } ?: pipelineSelectedStep(session)
        }

        /** A etapa cujo log a tela mostra: a escolhida da sessão aberta; sem sessão aberta, nenhuma. */
        val logStepId: String?
            get() = openSessionId?.let(::selectedStepId)

        /** A etapa [stepId] como o último instantâneo a descreve. */
        fun step(stepId: String): DeployStep? = run.sessions.flatMap { it.steps }.firstOrNull { it.id == stepId }
    }
}

/**
 * O corpo da execução do tipo `deploy` (S29b, spec 346): lê o instantâneo que o pipeline relatou
 * (`GET /api/agent-runs/{runId}/deploy`), guarda a sessão e a etapa que a pessoa abriu e se relê a cada
 * [app.braid.mobile.domain.polling.AGENT_POLL_MS] enquanto o instantâneo diz que o pipeline roda (e a tela está à vista). O
 * título, o status e o tempo da execução são da tela dela, que lê `GET /api/agent-runs/{runId}`.
 */
@HiltViewModel
class DeployRunViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val runs: DeployRunRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val runId: String = checkNotNull(savedState["runId"]) { "A execução abre com o id dela" }
        private val mutableState = MutableStateFlow<DeployRunUiState>(DeployRunUiState.Loading)
        val state: StateFlow<DeployRunUiState> = mutableState.asStateFlow()

        private val mutableLog = MutableStateFlow<DeployLogView?>(null)

        /** O log da etapa que o painel mostra (a escolhida da sessão aberta); `null` sem sessão aberta. */
        val log: StateFlow<DeployLogView?> = mutableLog.asStateFlow()
        private var visible = false
        private val polling = PollingLoop(viewModelScope)
        private var logJob: Job? = null

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = DeployRunUiState.Loading
            syncLog()
            viewModelScope.launch {
                val read = attempt { runs.run(runId) }
                val failure = read.exceptionOrNull()
                if (failure != null) {
                    mutableState.value =
                        if (failure is DeployRunNotFoundException) {
                            DeployRunUiState.Missing(DEPLOY_NOT_FOUND_TEXT)
                        } else {
                            DeployRunUiState.Failed(DEPLOY_LOAD_FAILED_TEXT)
                        }
                    return@launch
                }
                mutableState.value = DeployRunUiState.Content(run = read.getOrThrow(), now = clock.now())
                syncPolling()
                syncLog()
            }
        }

        /**
         * O puxar para recarregar: relê o instantâneo, sem o esqueleto. A execução que "não existe mais" (404 e 403) vai para a
         * mensagem, como na primeira leitura; qualquer outra falha mantém a tela e acende [DeployRunUiState.Content.pullNotice].
         * Não faz nada com outro puxar em curso.
         */
        fun pull() {
            val content = current() ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = attempt { runs.run(runId) }
                    if (read.exceptionOrNull() is DeployRunNotFoundException) {
                        mutableState.value = DeployRunUiState.Missing(DEPLOY_NOT_FOUND_TEXT)
                        return@launch
                    }
                    val loaded = read.getOrNull()
                    updateContent {
                        it.copy(
                            run = pulledRun(it.run, loaded),
                            now = if (loaded != null) clock.now() else it.now,
                            pullNotice = if (loaded != null) null else DEPLOY_PULL_FAILED_TEXT,
                        )
                    }
                    syncPolling()
                    syncLog()
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /**
         * O instantâneo que o puxar guarda: o lido, salvo se ele ainda diz `running` e a batida (que correu enquanto o puxar
         * lia) já guardou a execução terminada: o terminal não volta a rodar por uma leitura velha.
         */
        private fun pulledRun(
            stored: DeployRun,
            pulled: DeployRun?,
        ): DeployRun =
            when {
                pulled == null -> stored
                isDeployRunning(pulled) && !isDeployRunning(stored) -> stored
                else -> pulled
            }

        /** A tela está à vista (resumida) ou não: a releitura só anda com ela à vista. */
        fun setVisible(value: Boolean) {
            visible = value
            syncPolling()
            syncLog()
        }

        /** Abre a sessão; tocar na aberta fecha todas. A escolha da pessoa vale até ela mudar, e o pipeline deixa de a levar. */
        fun toggleSession(sessionId: String) {
            updateContent {
                it.copy(sessionPick = if (it.openSessionId == sessionId) SessionPick.Closed else SessionPick.Opened(sessionId))
            }
            syncLog()
        }

        /** Escolhe a etapa [stepId] da sessão [sessionId]: o painel do log lê dela. */
        fun selectStep(
            sessionId: String,
            stepId: String,
        ) {
            updateContent { it.copy(stepPicks = it.stepPicks + (sessionId to stepId)) }
            syncLog()
        }

        private fun syncPolling() {
            polling.sync(active = { visible && current()?.run?.let(::isDeployRunning) == true }) { tick() }
        }

        /** Uma batida: relê o instantâneo. Falha mantém o que está na tela; a próxima tenta de novo. */
        private suspend fun tick() {
            attempt { runs.run(runId) }.getOrNull()?.let { run -> updateContent { it.copy(run = run, now = clock.now()) } }
            syncLog()
        }

        /**
         * Põe o painel do log na etapa certa e o mantém lido. A etapa é a escolhida da sessão aberta e muda com a escolha da
         * pessoa e com o pipeline (enquanto ela não escolheu): trocar a etapa recomeça do deslocamento 0, sem mostrar o log da
         * anterior. A leitura anda só com a tela à vista e, como a do web, relê a cada [DEPLOY_LOG_POLL_MS] enquanto a etapa
         * roda ou falta ler o que o instantâneo declara; a primeira leitura vem logo, mesmo com a etapa já terminada.
         */
        private fun syncLog() {
            val stepId = current()?.logStepId
            if (stepId == null) {
                logJob?.cancel()
                logJob = null
                mutableLog.value = null
                return
            }
            if (mutableLog.value?.stepId != stepId) {
                logJob?.cancel()
                logJob = null
                mutableLog.value = DeployLogView(stepId)
            }
            if (visible && logJob?.isActive != true && wantsLog(stepId)) {
                logJob =
                    viewModelScope.launch {
                        while (isActive && visible && wantsLog(stepId)) {
                            readLog(stepId)
                            delay(DEPLOY_LOG_POLL_MS)
                        }
                    }
            }
        }

        private fun wantsLog(stepId: String): Boolean {
            val view = mutableLog.value?.takeIf { it.stepId == stepId } ?: return false
            val step = current()?.step(stepId) ?: return false
            return !view.loaded || keepsReadingDeployLog(step, view.state, view.running ?: false)
        }

        /** Uma leitura do log a partir do deslocamento já lido. Falha mantém o texto e marca [DeployLogView.failed]; a próxima batida tenta de novo. */
        private suspend fun readLog(stepId: String) {
            val before = mutableLog.value?.takeIf { it.stepId == stepId } ?: return
            val read = attempt { runs.log(runId, stepId, before.state.nextOffset) }
            val merged = read.getOrNull()?.let { mergeDeployLog(before.state, it) }
            // Um log de ~1 MiB relido a cada 2 s não passa pela thread principal.
            val lines =
                if (merged == null || merged.chunks.size == before.state.chunks.size) {
                    before.lines
                } else {
                    withContext(Dispatchers.Default) { deployLogLines(merged.chunks, ::formatTime) }
                }
            mutableLog.update { view ->
                when {
                    view == null || view.stepId != stepId -> view
                    merged == null -> view.copy(failed = true)
                    else -> view.copy(state = merged, lines = lines, loaded = true, failed = false, running = read.getOrThrow().running)
                }
            }
        }

        private fun current(): DeployRunUiState.Content? = mutableState.value as? DeployRunUiState.Content

        private fun updateContent(transform: (DeployRunUiState.Content) -> DeployRunUiState.Content) {
            mutableState.update { (it as? DeployRunUiState.Content)?.let(transform) ?: it }
        }

        private suspend fun <T> attempt(block: suspend () -> T): Result<T> =
            try {
                Result.success(block())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Result.failure(failure)
            }
    }
