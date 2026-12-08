package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.polling.SCHEDULED_IDLE_POLL_MS
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskDetail
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskNotFoundException
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.nextRuns
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID
import javax.inject.Inject

const val RUN_NOW_FAILED_TEXT = "Não foi possível executar agora. Tente de novo."
const val RUN_ALREADY_OPEN_TEXT = "Já há uma execução em andamento."
const val SCHEDULE_MISSING_TEXT = "Esta tarefa não tem agendamento."
const val SCHEDULE_LOAD_FAILED_TEXT = "Não foi possível carregar o agendamento e as execuções."

private const val NEXT_RUNS = 3

/** Por que o agendamento não está na tela: a tarefa não tem um, ou a leitura falhou. */
enum class ScheduleProblem { Missing, Failed }

sealed interface ScheduledTaskUiState {
    data object Loading : ScheduledTaskUiState

    /** 404 e 403: "Tarefa não encontrada." */
    data object Missing : ScheduledTaskUiState

    data object Failed : ScheduledTaskUiState

    data class Content(
        val task: TaskDetail,
        /** O instante da última leitura: as próximas execuções contam dele. */
        val now: Instant,
        /** O agendamento, o status e o histórico; `null` até a primeira leitura, ou quando ela não deu. */
        val scheduled: ScheduledTask? = null,
        val problem: ScheduleProblem? = null,
        /** O "Executar agora" está em voo. */
        val starting: Boolean = false,
        val runError: String? = null,
        val refreshing: Boolean = false,
        val pullNotice: String? = null,
    ) : ScheduledTaskUiState {
        /** A leitura da tarefa agendada é mais nova que a da tarefa. */
        val status: TaskStatus? get() = scheduled?.status ?: task.status

        /** As execuções, da mais recente para a mais antiga; a que não começou fica no fim. */
        val runs: List<ScheduledRun> get() = scheduled?.runs.orEmpty().sortedByDescending { it.startedAt ?: Instant.MIN }

        val running: Boolean get() = status == TaskStatus.Running || runs.any { isOpenAgentStatus(it.status) }

        /** Nada em execução, mas há um horário marcado: ela pode disparar a qualquer momento. */
        val awaitsSchedule: Boolean get() = !running && scheduled?.nextRunAt != null

        /** "Executar agora" desligado e escrito "Executando…". */
        val busy: Boolean get() = running || starting

        val loadingSchedule: Boolean get() = scheduled == null && problem == null

        /** Sem a leitura, "nenhuma execução" seria mentira: a seção só fica para o que há a mostrar ou a esperar. */
        val showsRuns: Boolean get() = problem == null || runs.isNotEmpty()

        val nextRuns: List<Instant> get() = scheduled?.schedule?.let { nextRuns(it, now, NEXT_RUNS) }.orEmpty()
    }
}

/**
 * O detalhe da tarefa agendada: a tarefa, o agendamento com as execuções, "Executar agora" e, com a tela à vista, a
 * releitura a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS] durante uma execução e a cada [SCHEDULED_IDLE_POLL_MS]
 * enquanto só há um horário marcado.
 */
@HiltViewModel
class ScheduledTaskViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val tasks: TaskDetailRepository,
        private val scheduledTasks: ScheduledTaskRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val taskId: String = checkNotNull(savedState["taskId"]) { "O detalhe abre com o id da tarefa" }
        private val mutableState = MutableStateFlow<ScheduledTaskUiState>(ScheduledTaskUiState.Loading)
        val state: StateFlow<ScheduledTaskUiState> = mutableState.asStateFlow()
        private var visible = false
        private var left = false
        private val busyPolling = PollingLoop(viewModelScope)
        private val idlePolling = PollingLoop(viewModelScope, SCHEDULED_IDLE_POLL_MS)

        /**
         * A chave do "Executar agora" desta tela. Fica até a API responder, para repetir sem duplicar, e muda depois: a
         * mesma chave devolveria a resposta de antes.
         */
        private var runKey: String? = null

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ScheduledTaskUiState.Loading
            viewModelScope.launch {
                try {
                    val task = tasks.task(taskId)
                    mutableState.value = ScheduledTaskUiState.Content(task = task, now = clock.now())
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: TaskNotFoundException) {
                    mutableState.value = ScheduledTaskUiState.Missing
                    return@launch
                } catch (failure: Exception) {
                    mutableState.value = ScheduledTaskUiState.Failed
                    return@launch
                }
                readSchedule()
            }
        }

        /** A tela está à vista (resumida) ou não. Voltar a ela relê tudo: uma execução pode ter sido cancelada lá dentro. */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && current() != null) {
                viewModelScope.launch { readAll() }
            }
            syncPolling()
        }

        /** O puxar para recarregar: relê a tarefa e o agendamento; se uma leitura falha, a tela fica e avisa. */
        fun pull() {
            val content = current() ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = readAll()
                    updateContent { it.copy(pullNotice = if (read) null else FAILED_TASK_PULL_NOTICE) }
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** "Executar agora". Não faz nada com uma execução aberta ou outro pedido em voo. */
        fun runNow() {
            val content = current() ?: return
            if (content.busy) return
            updateContent { it.copy(starting = true, runError = null) }
            val key = runKey ?: UUID.randomUUID().toString().also { runKey = it }
            viewModelScope.launch {
                try {
                    scheduledTasks.runNow(taskId, key)
                    runKey = null
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (open: RunAlreadyOpenException) {
                    runKey = null
                    updateContent { it.copy(runError = RUN_ALREADY_OPEN_TEXT) }
                } catch (failure: Exception) {
                    updateContent { it.copy(starting = false, runError = RUN_NOW_FAILED_TEXT) }
                    return@launch
                }
                // A execução já existe: se a releitura falhar, o puxar a traz.
                readSchedule()
                updateContent { it.copy(starting = false) }
            }
        }

        /** Relê a tarefa e o agendamento sem apagar o que está na tela; `false` quando uma das leituras falhou. */
        private suspend fun readAll(): Boolean {
            val taskRead =
                try {
                    val task = tasks.task(taskId)
                    updateContent { it.copy(task = task) }
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: TaskNotFoundException) {
                    mutableState.value = ScheduledTaskUiState.Missing
                    return true
                } catch (failure: Exception) {
                    false
                }
            return readSchedule() && taskRead
        }

        private suspend fun readSchedule(): Boolean {
            val read =
                try {
                    val scheduled = scheduledTasks.scheduled(taskId)
                    updateContent { it.copy(scheduled = scheduled, problem = null, now = clock.now()) }
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ScheduleNotFoundException) {
                    updateContent { it.copy(scheduled = null, problem = ScheduleProblem.Missing) }
                    true
                } catch (failure: Exception) {
                    updateContent { it.copy(problem = if (it.scheduled == null) ScheduleProblem.Failed else null) }
                    false
                }
            syncPolling()
            return read
        }

        /** Em execução, relê a cada intervalo curto; aguardando um horário marcado, sem pressa, para notar que ele disparou. */
        private fun syncPolling() {
            busyPolling.sync(active = { visible && current()?.running == true }) { readSchedule() }
            idlePolling.sync(active = { visible && current()?.awaitsSchedule == true }) { readSchedule() }
        }

        private fun current(): ScheduledTaskUiState.Content? = mutableState.value as? ScheduledTaskUiState.Content

        private fun updateContent(transform: (ScheduledTaskUiState.Content) -> ScheduledTaskUiState.Content) {
            mutableState.update { (it as? ScheduledTaskUiState.Content)?.let(transform) ?: it }
        }
    }
