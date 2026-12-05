package app.braid.mobile.ui.taskdetail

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
import app.braid.mobile.domain.task.TaskDetail
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskNotFoundException
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.formatTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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

sealed interface DeployTaskUiState {
    data object Loading : DeployTaskUiState

    /** A tarefa ou a execução não existe ou é de outro usuário (404 e 403). */
    data class Missing(
        val message: String,
    ) : DeployTaskUiState

    data class Failed(
        val message: String,
    ) : DeployTaskUiState

    data class Content(
        val task: TaskDetail,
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
    ) : DeployTaskUiState {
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
 * O detalhe da tarefa de deploy: lê a tarefa e o instantâneo que o pipeline relatou, guarda a sessão e a etapa que a
 * pessoa abriu e se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS] enquanto o instantâneo diz que o
 * pipeline roda (e a tela está à vista). Não passa por `AgentRequestRepository`: a tarefa de deploy não é um pedido.
 */
@HiltViewModel
class DeployTaskViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val tasks: TaskDetailRepository,
        private val runs: DeployRunRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val taskId: String = checkNotNull(savedState["taskId"]) { "O detalhe abre com o id da tarefa" }
        private val mutableState = MutableStateFlow<DeployTaskUiState>(DeployTaskUiState.Loading)
        val state: StateFlow<DeployTaskUiState> = mutableState.asStateFlow()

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
            mutableState.value = DeployTaskUiState.Loading
            syncLog()
            viewModelScope.launch {
                val (task, run) = readBoth()
                val failure = task.exceptionOrNull() ?: run.exceptionOrNull()
                if (failure != null) {
                    mutableState.value =
                        when (failure) {
                            is TaskNotFoundException -> DeployTaskUiState.Missing(AGENT_TASK_NOT_FOUND_TEXT)
                            is DeployRunNotFoundException -> DeployTaskUiState.Missing(DEPLOY_NOT_FOUND_TEXT)
                            else -> DeployTaskUiState.Failed(DEPLOY_LOAD_FAILED_TEXT)
                        }
                    return@launch
                }
                mutableState.value = DeployTaskUiState.Content(task = task.getOrThrow(), run = run.getOrThrow(), now = clock.now())
                syncPolling()
                syncLog()
            }
        }

        /**
         * O puxar para recarregar: relê a tarefa e o instantâneo de uma vez, sem o esqueleto. A tarefa que "não existe
         * mais" (404 e 403) vai para a mensagem, como na primeira leitura; qualquer outra falha mantém a tela, aplica a
         * leitura que deu certo e acende [DeployTaskUiState.Content.pullNotice]. Não faz nada com outro puxar em curso.
         */
        fun pull() {
            val content = current() ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val (task, run) = readBoth()
                    val missing = task.exceptionOrNull() ?: run.exceptionOrNull()
                    if (missing is TaskNotFoundException || missing is DeployRunNotFoundException) {
                        mutableState.value =
                            DeployTaskUiState.Missing(
                                if (missing is TaskNotFoundException) AGENT_TASK_NOT_FOUND_TEXT else DEPLOY_NOT_FOUND_TEXT,
                            )
                        return@launch
                    }
                    val loadedTask = task.getOrNull()
                    val loadedRun = run.getOrNull()
                    updateContent {
                        it.copy(
                            task = loadedTask ?: it.task,
                            run = pulledRun(it.run, loadedRun),
                            now = if (loadedTask != null || loadedRun != null) clock.now() else it.now,
                            pullNotice = if (loadedTask != null && loadedRun != null) null else FAILED_AGENT_PULL_NOTICE,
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

        private suspend fun readBoth(): Pair<Result<TaskDetail>, Result<DeployRun>> =
            coroutineScope {
                val readTask = async { attempt { tasks.task(taskId) } }
                val readRun = async { attempt { runs.run(taskId) } }
                readTask.await() to readRun.await()
            }

        private fun syncPolling() {
            polling.sync(active = { visible && current()?.run?.let(::isDeployRunning) == true }) { tick() }
        }

        /**
         * Uma batida: relê o instantâneo e, em seguida, a tarefa (o status e a data vêm dela). A última batida, a que vê
         * o pipeline terminar, também relê a tarefa. Falha numa leitura mantém o que está na tela; a próxima tenta de novo.
         */
        private suspend fun tick() {
            attempt { runs.run(taskId) }.getOrNull()?.let { run -> updateContent { it.copy(run = run, now = clock.now()) } }
            attempt { tasks.task(taskId) }.getOrNull()?.let { task -> updateContent { it.copy(task = task, now = clock.now()) } }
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
            val read = attempt { runs.log(taskId, stepId, before.state.nextOffset) }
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

        private fun current(): DeployTaskUiState.Content? = mutableState.value as? DeployTaskUiState.Content

        private fun updateContent(transform: (DeployTaskUiState.Content) -> DeployTaskUiState.Content) {
            mutableState.update { (it as? DeployTaskUiState.Content)?.let(transform) ?: it }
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
