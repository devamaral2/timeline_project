package app.braid.mobile.ui.scheduled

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
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.task.ScheduledTask
import app.braid.mobile.domain.task.momentLabel
import app.braid.mobile.domain.task.scheduledTaskStatusName
import app.braid.mobile.domain.timeline.scheduleLabel
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.tasks.AgentStatusIcon

/**
 * As tarefas agendadas (S31b, spec 346), a lista que o web tem em `execucoes/agendadas`: o nome, o estado, o agendamento por
 * extenso e a próxima vez de cada uma. Tocar abre o detalhe; "Nova agendada" abre o formulário de criação.
 */
@Composable
fun ScheduledTasksPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onNew: () -> Unit,
    viewModel: ScheduledTasksViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ScheduledTasksScreen(state, onBack, onOpen, onNew, onRetry = viewModel::retry, onRefresh = viewModel::pull)
}

@Composable
internal fun ScheduledTasksScreen(
    state: ScheduledTasksUiState,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onNew: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
) {
    val content = state as? ScheduledTasksUiState.Content
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "AGENDADAS", onBack = onBack)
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
                when (state) {
                    ScheduledTasksUiState.Loading -> Message(SCHEDULED_LIST_LOADING_TEXT)
                    ScheduledTasksUiState.Failed -> {
                        Message(SCHEDULED_LIST_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ScheduledTasksUiState.Content -> {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                state.title,
                                modifier = Modifier.weight(1f),
                                color = MaterialTheme.colorScheme.onBackground,
                                fontSize = 20.sp,
                                lineHeight = 26.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            BraidPill(text = "Nova agendada", onClick = onNew)
                        }
                        state.pullNotice?.let { NoticeLine(it) }
                        if (state.tasks.isEmpty()) {
                            Message("Nenhuma tarefa agendada. Uma tarefa agendada pede algo ao agente toda vez que o horário chega.")
                        } else {
                            Column {
                                HorizontalDivider(color = hairlineColor())
                                state.tasks.forEach { task ->
                                    ScheduledTaskRow(task) { onOpen(task.id) }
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
private fun ScheduledTaskRow(
    task: ScheduledTask,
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
        AgentStatusIcon(status = task.status, size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(task.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(scheduledTaskStatusName(task.status), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                task.schedule?.let { Text(scheduleLabel(it), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp) }
                task.nextRunAt?.let {
                    Text("próxima: ${momentLabel(it)}", color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                }
            }
            ProjectLine(task.project)
        }
    }
}
