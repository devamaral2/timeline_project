package app.braid.mobile.ui.scheduled

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.polling.SCHEDULED_IDLE_POLL_MS
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RunAlreadyOpenException
import app.braid.mobile.domain.task.RunFreeRefusedException
import app.braid.mobile.domain.task.RunLimitRefusedException
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.editedSchedule
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.nextRuns
import app.braid.mobile.domain.timeline.scheduleProblem
import app.braid.mobile.ui.taskdetail.DeleteDialog
import app.braid.mobile.ui.taskedit.ScheduledAction
import app.braid.mobile.ui.taskedit.activation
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
const val SCHEDULED_PULL_FAILED_TEXT = "Não foi possível atualizar a tarefa agendada. Tente novamente."
const val SCHEDULED_GONE_TEXT = "Esta tarefa já não existe. Ela foi apagada em outro lugar."
const val SCHEDULED_DELETE_FAILED_TEXT = "Não foi possível excluir a tarefa agendada. Tente novamente."
const val SCHEDULE_OUTDATED_TEXT = "Não foi possível atualizar a tela. Tentando de novo…"

private const val NEXT_RUNS = 3

/** O que a confirmação de exclusão diz que vai junto. */
const val SCHEDULED_DELETE_WARNING =
    "As execuções vão junto e nada mais é agendado. " +
        "A que estiver em andamento é cancelada, mas o que ela já começou ainda pode terminar."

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
        /** A tarefa agendada lida: o status, o agendamento, o histórico, o nome, a instrução e o projeto. */
        val scheduled: ScheduledTask,
        /** O instante da última leitura: as próximas execuções contam dele. */
        val now: Instant,
        /** O "Executar agora" está em voo. */
        val starting: Boolean = false,
        val runError: String? = null,
        /** O "Ativar" está em voo, e por que a última tentativa não passou. */
        val activating: Boolean = false,
        val activationError: String? = null,
        /** O erro é o fim do uso grátis (spec #436): o texto do servidor diz o total, e a tela leva a "Modelos e agentes". */
        val freeRefused: Boolean = false,
        val refreshing: Boolean = false,
        val pullNotice: String? = null,
        /** Uma ação foi aceita e nenhuma leitura de depois dela chegou: a tela segue tentando ler. */
        val outdated: Boolean = false,
        /** O "Alterar agendamento" aberto, com o que está nos campos. */
        val edit: ScheduleEdit? = null,
        val delete: DeleteDialog = DeleteDialog(),
        /** Excluída: a tela vai para a lista de tarefas agendadas. */
        val deleted: Boolean = false,
    ) : ScheduledTaskUiState {
        val id: String get() = scheduled.id
        val status: TaskStatus? get() = scheduled.status
        val name: String get() = scheduled.name
        val description: String get() = scheduled.description
        val project: Project get() = scheduled.project
        val updatedAt: Instant? get() = scheduled.updatedAt

        /** O agendamento que a seção descreve: o do editor, enquanto aberto, ou o gravado. */
        val shownSchedule: Schedule? get() = edit?.draft ?: scheduled.schedule

        /** O que impede o que está no editor de ser salvo. O que não mudou não é validado de novo. */
        val editProblem: String?
            get() = edit?.draft?.takeIf { it != scheduled.schedule }?.let { scheduleProblem(it, now) }

        /** As execuções na ordem da API, da mais nova para a mais antiga. */
        val runs: List<ScheduledRun> get() = scheduled.runs

        val running: Boolean get() = status == TaskStatus.Running || runs.any { isOpenAgentStatus(it.status) }

        /**
         * Nada em execução, mas ela espera um horário, uma nova tentativa (que a de uma única vez aguarda sem próximo
         * horário marcado) ou a ativação, que pode vir de outro lugar.
         */
        val awaitsSchedule: Boolean
            get() = !running && (status == TaskStatus.Preparing || status == TaskStatus.Queued || awaitingActivation)

        /** Um agente criou ou alterou a tarefa e ela só roda depois de ativada (ADR 0081). */
        val awaitingActivation: Boolean get() = status == TaskStatus.AwaitingActivation

        /** "Executar agora" desligado e escrito "Executando…". */
        val busy: Boolean get() = running || starting

        val outdatedNotice: String? get() = SCHEDULE_OUTDATED_TEXT.takeIf { outdated }

        val nextRuns: List<Instant>
            get() =
                if (awaitingActivation || editProblem != null) {
                    emptyList()
                } else {
                    shownSchedule?.let { nextRuns(it, now, NEXT_RUNS) }.orEmpty()
                }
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
        private val scheduledTasks: ScheduledTaskRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val taskId: String = checkNotNull(savedState["scheduleId"]) { "O detalhe abre com o id da tarefa agendada" }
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
                    val scheduled = scheduledTasks.scheduled(taskId)
                    mutableState.value = ScheduledTaskUiState.Content(scheduled = scheduled, now = clock.now())
                    appliedRead = ++reads
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ScheduleNotFoundException) {
                    mutableState.value = ScheduledTaskUiState.Missing
                } catch (failure: Exception) {
                    mutableState.value = ScheduledTaskUiState.Failed
                }
                syncPolling()
            }
        }

        /** A tela está à vista (resumida) ou não. Voltar a ela relê tudo: uma execução pode ter sido cancelada lá dentro. */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && current() != null) {
                viewModelScope.launch { readSchedule() }
            }
            syncPolling()
        }

        /** O puxar para recarregar: relê o agendamento; se a leitura falha, a tela fica e avisa. */
        fun pull() {
            val content = current() ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = readSchedule()
                    updateContent { it.copy(pullNotice = if (read) null else SCHEDULED_PULL_FAILED_TEXT) }
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** "Executar agora". Não faz nada com uma execução aberta ou outro pedido em voo. */
        fun runNow() {
            val content = current() ?: return
            if (content.busy) return
            updateContent { it.copy(starting = true, runError = null, freeRefused = false) }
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
                } catch (refused: RunLimitRefusedException) {
                    // Nada foi criado: quando um pedido terminar, a próxima tentativa abre um novo.
                    runKey = null
                    updateContent { it.copy(starting = false, runError = refused.text) }
                    return@launch
                } catch (refused: RunFreeRefusedException) {
                    // Nada foi criado, e a recusa é uma resposta: a próxima tentativa (depois de salvar uma chave) abre um pedido novo.
                    runKey = null
                    updateContent { it.copy(starting = false, runError = refused.text, freeRefused = true) }
                    return@launch
                } catch (failure: Exception) {
                    updateContent { it.copy(starting = false, runError = RUN_NOW_FAILED_TEXT) }
                    return@launch
                }
                readAfterAction()
                updateContent { it.copy(starting = false) }
            }
        }

        /** "Ativar": uma vez por toque; aceito, a tela relê a tarefa. */
        fun activate() {
            val content = current() ?: return
            if (!content.awaitingActivation || content.activating) return
            updateContent { it.copy(activating = true, activationError = null) }
            viewModelScope.launch {
                val activation = scheduledTasks.activation(taskId)
                if (activation.activated) readAfterAction()
                updateContent { it.copy(activating = false, activationError = activation.failure) }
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
                val saved = content.scheduled.schedule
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
            val scheduled = content.scheduled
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
                    updateDelete { it.copy(running = false, gone = true, error = SCHEDULED_GONE_TEXT) }
                } catch (failure: Exception) {
                    updateDelete { it.copy(running = false, error = SCHEDULED_DELETE_FAILED_TEXT) }
                }
            }
        }

        private fun updateEdit(transform: (ScheduleEdit) -> ScheduleEdit) = updateContent { it.copy(edit = it.edit?.let(transform)) }

        private fun updateDelete(transform: (DeleteDialog) -> DeleteDialog) = updateContent { it.copy(delete = transform(it.delete)) }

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
                    apply { it.copy(scheduled = scheduled, now = clock.now()) }
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: ScheduleNotFoundException) {
                    // Apagada em outro lugar: a tela passa a "Tarefa agendada não encontrada.".
                    if (!superseded()) mutableState.value = ScheduledTaskUiState.Missing
                    true
                } catch (failure: Exception) {
                    if (!superseded()) updateContent { it.copy(outdated = appliedRead < actionRead) }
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
