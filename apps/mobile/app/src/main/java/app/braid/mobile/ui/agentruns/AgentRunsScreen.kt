package app.braid.mobile.ui.agentruns

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.runKindLabel
import app.braid.mobile.domain.agentrun.runTitle
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * As execuções de agente (S31b, spec 346): a lista enxuta do que o web tem em `execucoes`, da mais nova para a mais antiga, com o
 * título, o tipo, o estado e o tempo. Tocar abre a execução; "Tarefas agendadas" leva à gestão delas. Sem os filtros e o
 * histórico por situação do web.
 */
@Composable
fun AgentRunsPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenScheduled: () -> Unit,
    viewModel: AgentRunsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    AgentRunsScreen(state, onBack, onOpen, onOpenScheduled, onRetry = viewModel::retry, onRefresh = viewModel::pull)
}

@Composable
internal fun AgentRunsScreen(
    state: AgentRunsUiState,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenScheduled: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
) {
    val content = state as? AgentRunsUiState.Content
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "EXECUÇÕES", onBack = onBack)
        BraidPullToRefresh(
            refreshing = content?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = content != null,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                UnderlinedAction("Tarefas agendadas", onClick = onOpenScheduled)
                when (state) {
                    AgentRunsUiState.Loading -> Message(RUNS_LOADING_TEXT)
                    AgentRunsUiState.Failed -> {
                        Message(RUNS_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is AgentRunsUiState.Content -> {
                        state.pullNotice?.let { NoticeLine(it) }
                        if (state.runs.isEmpty()) {
                            Message("Nenhuma execução ainda. Peça algo ao assistente e acompanhe o que ele faz.")
                        } else {
                            Column {
                                HorizontalDivider(color = hairlineColor())
                                state.runs.forEach { run ->
                                    RunRow(run, state.now) { onOpen(run.id) }
                                    HorizontalDivider(color = hairlineColor())
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RunRow(
    run: AgentRun,
    now: Instant,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // O estado sai por extenso ao lado: o ícone só enfeita.
        AgentStatusIcon(status = run.status.taskStatus(), size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(runTitle(run), color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(runKindLabel(run.kind), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                Text(run.status.label, color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                Text(
                    runDuration(run)?.takeUnless { run.status.active } ?: whenLabel(run.createdAt, now),
                    color = scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}
