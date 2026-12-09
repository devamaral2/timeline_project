package app.braid.mobile.ui.taskedit

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.task.AgentOption
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduledTaskInput
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskNotFoundException
import app.braid.mobile.domain.task.editedSchedule
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.defaultSchedule
import app.braid.mobile.domain.timeline.nextRuns
import app.braid.mobile.domain.timeline.scheduleProblem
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

const val SCHEDULED_NAME_MISSING = "Dê um nome à tarefa agendada."
const val SCHEDULED_INSTRUCTION_MISSING = "Escreva a instrução para a IA."
const val SCHEDULED_NAME_MAX = 200
const val SCHEDULED_INSTRUCTION_MAX = 4000

private const val NEXT_RUNS = 3

/** O que a pessoa já tinha preenchido, e que passa de um formulário de criação ao outro. */
data class NewTaskCarry(
    val name: String,
    val description: String,
    val project: Project?,
)

sealed interface ScheduledFormUiState {
    data object Loading : ScheduledFormUiState

    /** 404 e 403: "Tarefa não encontrada." */
    data object Missing : ScheduledFormUiState

    data object Failed : ScheduledFormUiState

    /** A tarefa não tem um agendamento que o app entenda: não se edita aqui. */
    data object NotEditable : ScheduledFormUiState

    /** O formulário aberto: [taskId] é `null` na criação; [saved] é o agendamento gravado, na edição. */
    data class Form(
        val taskId: String?,
        val name: String,
        val description: String,
        val project: Project?,
        val schedule: Schedule,
        val saved: Schedule?,
        /** O perfil de agente que executa a tarefa (pelo código); `null` é "Escolher pelo pedido". */
        val agent: String? = null,
        /** O instante da última mudança: o problema e as próximas execuções contam dele. */
        val now: Instant,
        val nameError: String? = null,
        val descriptionError: String? = null,
        val saving: Boolean = false,
        val failure: String? = null,
        val done: Boolean = false,
    ) : ScheduledFormUiState {
        /** O que impede o agendamento de ser salvo. O gravado, enquanto não muda, não é validado de novo. */
        val problem: String? get() = problemAt(now)

        /** As próximas três execuções do que está nos campos; o que não dá para salvar não promete nenhuma. */
        val nextRuns: List<Instant> get() = if (problem != null) emptyList() else nextRuns(schedule, now, NEXT_RUNS)

        fun problemAt(moment: Instant): String? = if (schedule == saved) null else scheduleProblem(schedule, moment)
    }
}

/**
 * O formulário de criar e de editar a tarefa agendada: nome, instrução para a IA, projeto e agendamento. Na criação
 * (`taskId` ausente) o agendamento começa no padrão, no fuso do aparelho, e Salvar manda o `POST` com uma
 * `Idempotency-Key`. Na edição lê a tarefa e Salvar manda o `PUT`, que substitui tudo.
 */
@HiltViewModel
class ScheduledTaskFormViewModel
    @Inject
    constructor(
        savedState: SavedStateHandle,
        private val tasks: TaskDetailRepository,
        private val scheduledTasks: ScheduledTaskRepository,
        projects: ProjectRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val taskId: String? = savedState["taskId"]
        private val mutableState = MutableStateFlow<ScheduledFormUiState>(ScheduledFormUiState.Loading)
        val state: StateFlow<ScheduledFormUiState> = mutableState.asStateFlow()

        /** A escolha do projeto: entra no formulário, a gravação fica para o Salvar. */
        val projectPicker = TaskProjectPicker(viewModelScope, projects)

        /** Uma gravação por vez; vale antes da próxima atualização do estado, então dois toques não mandam duas. */
        private var busy = false

        /** O corpo da última criação enviada: só uma entrada diferente pede chave nova. */
        private var lastCreate: ScheduledTaskInput? = null
        private var idempotencyKey = UUID.randomUUID().toString()

        private val mutableAgentOptions = MutableStateFlow<List<AgentOption>>(emptyList())

        /**
         * Os perfis de agente que a API deixa esta pessoa escolher. Sem a resposta (ou sem os agentes pi neste ambiente)
         * a lista é vazia e o seletor não aparece; o agente já gravado na tarefa continua no formulário.
         */
        val agentOptions: StateFlow<List<AgentOption>> = mutableAgentOptions.asStateFlow()

        init {
            if (taskId == null) start(NewTaskCarry("", "", null)) else load(taskId)
            loadAgentOptions()
        }

        private fun loadAgentOptions() {
            viewModelScope.launch {
                try {
                    mutableAgentOptions.value = scheduledTasks.agentOptions()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    mutableAgentOptions.value = emptyList()
                }
            }
        }

        /**
         * A criação começa (ou recomeça) com o que a pessoa já tinha preenchido no formulário de tarefa. Com um envio em
         * voo não recomeça: a resposta dele fecharia o rascunho novo. A chave também fica, para o mesmo corpo, enviado de
         * novo depois de uma falha, não criar duas vezes.
         */
        fun start(carry: NewTaskCarry) {
            if (busy) return
            val now = clock.now()
            mutableState.value =
                ScheduledFormUiState.Form(
                    taskId = null,
                    name = carry.name.take(SCHEDULED_NAME_MAX),
                    description = carry.description.take(SCHEDULED_INSTRUCTION_MAX),
                    project = carry.project,
                    schedule = defaultSchedule(now, TimeZone.getDefault().id),
                    saved = null,
                    now = now,
                )
        }

        fun retry() {
            taskId?.let(::load)
        }

        private fun load(id: String) {
            mutableState.value = ScheduledFormUiState.Loading
            viewModelScope.launch {
                try {
                    val task = tasks.task(id)
                    val saved = task.card.schedule
                    mutableState.value =
                        if (saved == null) {
                            ScheduledFormUiState.NotEditable
                        } else {
                            ScheduledFormUiState.Form(
                                taskId = id,
                                name = task.card.name,
                                description = task.description,
                                project = task.card.project,
                                schedule = saved,
                                saved = saved,
                                agent = task.card.agent,
                                now = clock.now(),
                            )
                        }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (missing: TaskNotFoundException) {
                    mutableState.value = ScheduledFormUiState.Missing
                } catch (failure: Exception) {
                    mutableState.value = ScheduledFormUiState.Failed
                }
            }
        }

        fun changeName(name: String) = edit { it.copy(name = name.take(SCHEDULED_NAME_MAX)) }

        fun changeDescription(description: String) = edit { it.copy(description = description.take(SCHEDULED_INSTRUCTION_MAX)) }

        fun openProjectPicker() = projectPicker.open { project -> edit { it.copy(project = project) } }

        /** A escolha do agente: `null` volta a "Escolher pelo pedido", e o corpo vai sem o campo. */
        fun changeAgent(agent: String?) = edit { it.copy(agent = agent) }

        /** Troca um campo do agendamento; na edição, o que muda passa a valer no fuso do aparelho. */
        fun changeSchedule(change: (Schedule) -> Schedule) =
            edit { form ->
                val saved = form.saved
                val next =
                    if (saved == null) change(form.schedule) else editedSchedule(saved, form.schedule, change, TimeZone.getDefault().id)
                form.copy(schedule = next, now = clock.now())
            }

        /** Salvar: confere os campos e o agendamento, e então cria ou grava. A falha vira o aviso, e o digitado fica. */
        fun save() {
            val form = mutableState.value as? ScheduledFormUiState.Form ?: return
            if (busy) return
            val name = form.name.trim()
            val description = form.description.trim()
            val now = clock.now()
            updateForm {
                it.copy(
                    nameError = SCHEDULED_NAME_MISSING.takeIf { name.isEmpty() },
                    descriptionError = SCHEDULED_INSTRUCTION_MISSING.takeIf { description.isEmpty() },
                    now = now,
                )
            }
            val input = ScheduledTaskInput(name, description, form.project?.id?.ifEmpty { null }, form.schedule, form.agent)
            // O corpo já enviado vai de novo mesmo com o horário passado: se a resposta se perdeu, a chave a devolve.
            val repeated = form.taskId == null && input == lastCreate
            // O problema do agendamento já está na tela, sob os campos dele.
            if (name.isEmpty() || description.isEmpty() || (!repeated && form.problemAt(now) != null)) return

            busy = true
            updateForm { it.copy(saving = true, failure = null) }
            viewModelScope.launch {
                try {
                    if (form.taskId == null) {
                        scheduledTasks.create(input, keyFor(input))
                    } else {
                        scheduledTasks.update(form.taskId, input)
                    }
                    updateForm { it.copy(saving = false, done = true) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    val action = if (form.taskId == null) ScheduledAction.Create else ScheduledAction.Edit
                    updateForm { it.copy(saving = false, failure = scheduledTaskFailure(failure, action)) }
                    busy = false
                }
            }
        }

        /** A mesma chave enquanto o corpo for o mesmo; um corpo novo depois de uma falha pede outra. */
        private fun keyFor(input: ScheduledTaskInput): String {
            if (lastCreate != null && lastCreate != input) idempotencyKey = UUID.randomUUID().toString()
            lastCreate = input
            return idempotencyKey
        }

        /** O que a pessoa muda. Com a gravação a caminho não entra: ficaria fora do que foi enviado. */
        private fun edit(transform: (ScheduledFormUiState.Form) -> ScheduledFormUiState.Form) {
            if (!busy) updateForm(transform)
        }

        private fun updateForm(transform: (ScheduledFormUiState.Form) -> ScheduledFormUiState.Form) =
            mutableState.update { (it as? ScheduledFormUiState.Form)?.let(transform) ?: it }
    }
