package app.braid.mobile.ui.scheduled

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.polling.PollingLoop
import app.braid.mobile.domain.polling.SCHEDULED_IDLE_POLL_MS
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.ScheduledTaskRepository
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

const val SCHEDULED_LIST_LOADING_TEXT = "Carregando tarefas agendadas…"
const val SCHEDULED_LIST_FAILED_TEXT = "Não foi possível carregar as tarefas agendadas."
const val SCHEDULED_LIST_PULL_FAILED_TEXT = "Não foi possível atualizar as tarefas agendadas. Tente novamente."

sealed interface ScheduledTasksUiState {
    data object Loading : ScheduledTasksUiState

    /** A primeira leitura falhou: a tela avisa em vez de fingir que não há tarefas. */
    data object Failed : ScheduledTasksUiState

    data class Content(
        val tasks: List<ScheduledTask>,
        /** O instante da leitura: "próxima: hoje, 07:00" conta dele. */
        val now: Instant,
        val refreshing: Boolean = false,
        val pullNotice: String? = null,
    ) : ScheduledTasksUiState {
        /** "3 tarefas agendadas", "1 tarefa agendada". */
        val title: String get() = "${tasks.size} ${if (tasks.size == 1) "tarefa agendada" else "tarefas agendadas"}"
    }
}

/**
 * As tarefas agendadas do usuário (S31b, spec 346), por `GET /api/requests/scheduled`: o nome, o agendamento por extenso, o
 * estado e a próxima vez. Com a tela à vista, a lista se relê a cada [SCHEDULED_IDLE_POLL_MS], para notar a que disparou; a
 * leitura que falha depois da primeira mantém o que está na tela.
 */
@HiltViewModel
class ScheduledTasksViewModel
    @Inject
    constructor(
        private val scheduledTasks: ScheduledTaskRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow<ScheduledTasksUiState>(ScheduledTasksUiState.Loading)
        val state: StateFlow<ScheduledTasksUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope, SCHEDULED_IDLE_POLL_MS)

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = ScheduledTasksUiState.Loading
            viewModelScope.launch {
                val read = read()
                mutableState.value =
                    if (read != null) ScheduledTasksUiState.Content(read, clock.now()) else ScheduledTasksUiState.Failed
                syncPolling()
            }
        }

        /** O puxar para recarregar: relê sem o esqueleto; a falha mantém a lista e avisa. */
        fun pull() {
            val content = mutableState.value as? ScheduledTasksUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = read()
                    updateContent {
                        it.copy(
                            tasks = read ?: it.tasks,
                            now = if (read != null) clock.now() else it.now,
                            pullNotice = if (read != null) null else SCHEDULED_LIST_PULL_FAILED_TEXT,
                        )
                    }
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** A tela está à vista ou não; voltar a ela relê a lista (uma tarefa pode ter sido criada ou apagada lá dentro). */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && mutableState.value is ScheduledTasksUiState.Content) viewModelScope.launch { refreshQuietly() }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(active = { visible && mutableState.value is ScheduledTasksUiState.Content }) { refreshQuietly() }
        }

        private suspend fun refreshQuietly() {
            read()?.let { tasks -> updateContent { it.copy(tasks = tasks, now = clock.now()) } }
        }

        private suspend fun read(): List<ScheduledTask>? =
            try {
                scheduledTasks.list()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                null
            }

        private fun updateContent(transform: (ScheduledTasksUiState.Content) -> ScheduledTasksUiState.Content) {
            mutableState.update { (it as? ScheduledTasksUiState.Content)?.let(transform) ?: it }
        }
    }
