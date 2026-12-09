package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.polling.SCHEDULED_IDLE_POLL_MS
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskDetail
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskNotFoundException
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.editedSchedule
import app.braid.mobile.domain.task.isAwaitingSchedule
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.nextRuns
import app.braid.mobile.domain.timeline.scheduleProblem
import app.braid.mobile.ui.taskedit.ScheduledAction
import app.braid.mobile.ui.taskedit.scheduledTaskFailure
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.TimeZone
import java.util.UUID
import javax.inject.Inject

const val RUN_NOW_FAILED_TEXT = "Não foi possível executar agora. Tente de novo."
const val RUN_ALREADY_OPEN_TEXT = "Já há uma execução em andamento."
const val SCHEDULE_MISSING_TEXT = "Esta tarefa não tem agendamento."
const val SCHEDULE_LOAD_FAILED_TEXT = "Não foi possível carregar o agendamento e as execuções."
const val SCHEDULE_OUTDATED_TEXT = "Não foi possível atualizar a tela. Tentando de novo…"

private const val NEXT_RUNS = 3

/** O que a confirmação de exclusão diz que vai junto. */
const val SCHEDULED_DELETE_WARNING =
    "As execuções vão junto e nada mais é agendado. " +
        "A que estiver em andamento é cancelada, mas o que ela já começou ainda pode terminar."

/** Por que o agendamento não está na tela: a tarefa não tem um, ou a leitura falhou. */
enum class ScheduleProblem { Missing, Failed }

/** O editor do agendamento aberto no próprio detalhe. */
data class ScheduleEdit(
    val draft: Schedule,
    val saving: Boolean = false,
    /** Por que não gravou; o editor continua aberto. */
    val failure: String? = null,
)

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
        /** Uma ação foi aceita e nenhuma leitura de depois dela chegou: a tela segue tentando ler. */
        val outdated: Boolean = false,
        /** O "Alterar agendamento" aberto, com o que está nos campos. */
        val edit: ScheduleEdit? = null,
        val delete: DeleteDialog = DeleteDialog(),
        /** Excluída: a tela vai para a lista de tarefas. */
        val deleted: Boolean = false,
    ) : ScheduledTaskUiState {
        /** A leitura da tarefa agendada é mais nova que a da tarefa. */
        val status: TaskStatus? get() = scheduled?.status ?: task.status
        val name: String get() = scheduled?.name ?: task.card.name
        val description: String get() = scheduled?.description ?: task.description
        val project: Project get() = scheduled?.project ?: task.card.project

        /** O perfil de agente que executa a tarefa direto (ADR 0038); `null` quando a execução passa pelo roteador. */
        val agent: String? get() = scheduled?.agent ?: task.card.agent
        val updatedAt: Instant? get() = scheduled?.updatedAt ?: task.updatedAt

        /** O agendamento que a seção descreve: o do editor, enquanto aberto, ou o gravado. */
        val shownSchedule: Schedule? get() = edit?.draft ?: scheduled?.schedule

        /** O que impede o que está no editor de ser salvo. O que não mudou não é validado de novo. */
        val editProblem: String?
            get() = edit?.draft?.takeIf { it != scheduled?.schedule }?.let { scheduleProblem(it, now) }

        /** As execuções na ordem da API, da mais nova para a mais antiga. */
        val runs: List<ScheduledRun> get() = scheduled?.runs.orEmpty()

        val running: Boolean get() = status == TaskStatus.Running || runs.any { isOpenAgentStatus(it.status) }

        /**
         * Nada em execução, mas ela espera um horário ou uma nova tentativa (que a de uma única vez aguarda sem próximo
         * horário marcado): pode disparar a qualquer momento.
         */
        val awaitsSchedule: Boolean
            get() = !running && scheduled != null && isAwaitingSchedule(task.card.copy(status = status))

        /** "Executar agora" desligado e escrito "Executando…". */
        val busy: Boolean get() = running || starting

        val loadingSchedule: Boolean get() = scheduled == null && problem == null

        /** Sem agendamento lido, quem fala é o aviso de [problem]. */
        val outdatedNotice: String? get() = SCHEDULE_OUTDATED_TEXT.takeIf { outdated && problem == null }

        /** Sem a leitura, "nenhuma execução" seria mentira: a seção só fica para o que há a mostrar ou a esperar. */
        val showsRuns: Boolean get() = problem == null || runs.isNotEmpty()

        val nextRuns: List<Instant>
            get() = if (editProblem != null) emptyList() else shownSchedule?.let { nextRuns(it, now, NEXT_RUNS) }.orEmpty()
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

        /** As leituras do agendamento são numeradas na ordem em que saem: elas podem responder fora dela. */
        private var reads = 0

        /** A mais nova que chegou à tela. */
        private var appliedRead = 0

        /** A primeira que saiu depois da última ação aceita: uma anterior não sabe da ação. */
        private var actionRead = 0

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
                readAfterAction()
                updateContent { it.copy(starting = false) }
            }
        }

        /** "Alterar agendamento": abre o editor no próprio detalhe, com o gravado. */
        fun editSchedule() {
            val saved = current()?.scheduled?.schedule ?: return
            updateContent { it.copy(edit = ScheduleEdit(saved), now = clock.now()) }
        }

        /** Troca um campo no editor; o que muda passa a valer no fuso do aparelho. Gravando, nada muda: seria perdido. */
        fun changeSchedule(change: (Schedule) -> Schedule) =
            updateContent { content ->
                val saved = content.scheduled?.schedule
                val edit = content.edit
                if (saved == null || edit == null || edit.saving) {
                    content
                } else {
                    val draft = editedSchedule(saved, edit.draft, change, TimeZone.getDefault().id)
                    content.copy(edit = edit.copy(draft = draft), now = clock.now())
                }
            }

        fun cancelScheduleEdit() = updateContent { if (it.edit?.saving == true) it else it.copy(edit = null) }

        /** "Salvar agendamento": grava só o agendamento e relê o próximo instante. */
        fun saveSchedule() {
            val content = current() ?: return
            val edit = content.edit ?: return
            val scheduled = content.scheduled ?: return
            if (edit.saving) return
            if (edit.draft == scheduled.schedule) {
                updateContent { it.copy(edit = null) }
                return
            }
            val now = clock.now()
            if (scheduleProblem(edit.draft, now) != null) {
                updateContent { it.copy(now = now) }
                return
            }
            updateEdit { it.copy(saving = true, failure = null) }
            viewModelScope.launch {
                try {
                    scheduledTasks.updateSchedule(taskId, edit.draft)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    updateEdit { it.copy(saving = false, failure = scheduledTaskFailure(failure, ScheduledAction.Edit)) }
                    return@launch
                }
                readAfterAction()
                updateContent { it.copy(edit = null) }
            }
        }

        fun askDelete() = updateDelete { DeleteDialog(open = true) }

        fun dismissDelete() = updateDelete { if (it.running) it else DeleteDialog() }

        /** Exclui a tarefa agendada com as execuções; "já não existe" deixa só "Voltar" e outra falha avisa. */
        fun confirmDelete() {
            val content = current() ?: return
            if (content.delete.running) return
            updateDelete { it.copy(running = true, error = null) }
            viewModelScope.launch {
                try {
                    scheduledTasks.delete(taskId)
                    updateContent { it.copy(delete = DeleteDialog(), deleted = true) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ScheduleNotFoundException) {
                    updateDelete { it.copy(running = false, gone = true, error = GONE_TASK_NOTICE) }
                } catch (failure: Exception) {
                    updateDelete { it.copy(running = false, error = FAILED_DELETE_NOTICE) }
                }
            }
        }

        private fun updateEdit(transform: (ScheduleEdit) -> ScheduleEdit) = updateContent { it.copy(edit = it.edit?.let(transform)) }

        private fun updateDelete(transform: (DeleteDialog) -> DeleteDialog) = updateContent { it.copy(delete = transform(it.delete)) }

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

        /**
         * A releitura depois de uma ação aceita. A ação não se repete: se a leitura falhar, a tela avisa e segue
         * tentando só ler.
         */
        private suspend fun readAfterAction() {
            actionRead = reads + 1
            readSchedule()
        }

        /** `false` quando a leitura falhou. Uma que já foi superada por outra não mexe na tela nem conta como falha. */
        private suspend fun readSchedule(): Boolean {
            val number = ++reads

            fun superseded() = number < maxOf(appliedRead, actionRead)

            fun apply(change: (ScheduledTaskUiState.Content) -> ScheduledTaskUiState.Content) {
                if (superseded()) return
                appliedRead = number
                updateContent { change(it).copy(outdated = false) }
            }

            val read =
                try {
                    val scheduled = scheduledTasks.scheduled(taskId)
                    apply { it.copy(scheduled = scheduled, problem = null, now = clock.now()) }
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ScheduleNotFoundException) {
                    apply { it.copy(scheduled = null, problem = ScheduleProblem.Missing) }
                    true
                } catch (failure: Exception) {
                    if (!superseded()) {
                        updateContent {
                            it.copy(
                                problem = if (it.scheduled == null) ScheduleProblem.Failed else null,
                                outdated = appliedRead < actionRead,
                            )
                        }
                    }
                    superseded()
                }
            syncPolling()
            return read
        }

        /**
         * Em execução, ou sem ter lido o que uma ação mudou, relê a cada intervalo curto; aguardando um horário marcado,
         * sem pressa, para notar que ele disparou.
         */
        private fun syncPolling() {
            busyPolling.sync(active = { visible && current()?.let { it.running || it.outdated } == true }) { readSchedule() }
            idlePolling.sync(active = { visible && current()?.let { it.awaitsSchedule && !it.outdated } == true }) { readSchedule() }
        }

        private fun current(): ScheduledTaskUiState.Content? = mutableState.value as? ScheduledTaskUiState.Content

        private fun updateContent(transform: (ScheduledTaskUiState.Content) -> ScheduledTaskUiState.Content) {
            mutableState.update { (it as? ScheduledTaskUiState.Content)?.let(transform) ?: it }
        }
    }
