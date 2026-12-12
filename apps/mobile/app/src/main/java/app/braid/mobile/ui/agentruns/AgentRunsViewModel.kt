package app.braid.mobile.ui.agentruns

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunRepository
import app.braid.mobile.domain.polling.PollingLoop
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

const val RUNS_LOADING_TEXT = "Carregando execuções…"
const val RUNS_FAILED_TEXT = "Não foi possível carregar as execuções."
const val RUNS_PULL_FAILED_TEXT = "Não foi possível atualizar as execuções. Tente novamente."

/** Quantas execuções a lista pede: as mais novas. */
const val RUNS_LIMIT = 50

sealed interface AgentRunsUiState {
    data object Loading : AgentRunsUiState

    data object Failed : AgentRunsUiState

    data class Content(
        val runs: List<AgentRun>,
        val now: Instant,
        val refreshing: Boolean = false,
        val pullNotice: String? = null,
    ) : AgentRunsUiState
}

/**
 * As execuções de agente do usuário, da mais nova para a mais antiga (S31b, spec 346), por `GET /api/agent-runs`. Com alguma na
 * fila ou em andamento e a tela à vista, a lista se relê a cada [app.braid.mobile.domain.polling.AGENT_POLL_MS], em silêncio.
 */
@HiltViewModel
class AgentRunsViewModel
    @Inject
    constructor(
        private val runs: AgentRunRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow<AgentRunsUiState>(AgentRunsUiState.Loading)
        val state: StateFlow<AgentRunsUiState> = mutableState.asStateFlow()

        private var visible = false
        private var left = false
        private val polling = PollingLoop(viewModelScope)

        init {
            load()
        }

        fun retry() = load()

        private fun load() {
            mutableState.value = AgentRunsUiState.Loading
            viewModelScope.launch {
                val read = read()
                mutableState.value = if (read != null) AgentRunsUiState.Content(read, clock.now()) else AgentRunsUiState.Failed
                syncPolling()
            }
        }

        fun pull() {
            val content = mutableState.value as? AgentRunsUiState.Content ?: return
            if (content.refreshing) return
            updateContent { it.copy(refreshing = true) }
            viewModelScope.launch {
                try {
                    val read = read()
                    updateContent {
                        it.copy(
                            runs = read ?: it.runs,
                            now = if (read != null) clock.now() else it.now,
                            pullNotice = if (read != null) null else RUNS_PULL_FAILED_TEXT,
                        )
                    }
                    syncPolling()
                } finally {
                    updateContent { it.copy(refreshing = false) }
                }
            }
        }

        /** A tela está à vista ou não; voltar a ela relê a lista (uma execução pode ter começado ou terminado lá dentro). */
        fun setVisible(value: Boolean) {
            visible = value
            if (!value) left = true
            if (value && left && mutableState.value is AgentRunsUiState.Content) viewModelScope.launch { refreshQuietly() }
            syncPolling()
        }

        private fun syncPolling() {
            polling.sync(
                active = {
                    visible && (mutableState.value as? AgentRunsUiState.Content)?.runs?.any { it.status.active } == true
                },
            ) { refreshQuietly() }
        }

        private suspend fun refreshQuietly() {
            read()?.let { list -> updateContent { it.copy(runs = list, now = clock.now()) } }
        }

        private suspend fun read(): List<AgentRun>? =
            try {
                runs.list(RUNS_LIMIT)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                null
            }

        private fun updateContent(transform: (AgentRunsUiState.Content) -> AgentRunsUiState.Content) {
            mutableState.update { (it as? AgentRunsUiState.Content)?.let(transform) ?: it }
        }
    }
