package app.braid.mobile.ui.threads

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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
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
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.thread.Thread
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.runCountLabel
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * As threads (ADR 0045, spec 346): a lista de Execuções do web em grupos pela decisão da pessoa. "Aguardando revisão" abre a
 * lista, destacada; depois Rotinas, Reservados, Finalizadas (recolhida) e Recentes. Cada linha traz o título, o status da última
 * execução, o projeto, a contagem de execuções e o tempo; tocar abre a thread. "Tarefas agendadas" leva à gestão delas. Sem a busca
 * e o filtro por projeto do web.
 */
@Composable
fun ThreadsPage(
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenScheduled: () -> Unit,
    viewModel: ThreadsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ThreadsScreen(
        state = state,
        onBack = onBack,
        onOpen = onOpen,
        onOpenScheduled = onOpenScheduled,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onLoadMore = viewModel::loadMore,
    )
}

@Composable
internal fun ThreadsScreen(
    state: ThreadsUiState,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenScheduled: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
) {
    val content = state as? ThreadsUiState.Content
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
                    ThreadsUiState.Loading -> Message(THREADS_LOADING_TEXT)
                    ThreadsUiState.Failed -> {
                        Message(THREADS_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ThreadsUiState.Content -> {
                        state.notice?.let { NoticeLine(it) }
                        if (state.threads.isEmpty()) {
                            Message("Nenhuma execução ainda. Peça algo ao assistente e acompanhe o que ele faz.")
                        } else {
                            Groups(state, onOpen)
                            if (state.nextCursor != null) {
                                BraidPill(
                                    text = if (state.loadingMore) "Carregando…" else "Carregar mais",
                                    onClick = onLoadMore,
                                    enabled = !state.loadingMore,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Groups(
    state: ThreadsUiState.Content,
    onOpen: (String) -> Unit,
) {
    val groups = groupThreads(state.threads)
    ThreadGroup.entries.forEach { group ->
        val threads = groups[group].orEmpty()
        if (threads.isEmpty()) return@forEach
        // Finalizadas já não esperam nada da pessoa: abre recolhida, com a contagem à vista.
        var open by rememberSaveable(group) { mutableStateOf(group != ThreadGroup.Finished) }
        GroupHeader(group, threads.size, open, collapsible = group == ThreadGroup.Finished) { open = !open }
        if (open) {
            Column {
                HorizontalDivider(color = hairlineColor())
                threads.forEach { thread ->
                    ThreadRow(thread, state.projectNames[thread.projectId], state.now, highlighted = group == ThreadGroup.AwaitingReview) {
                        onOpen(thread.id)
                    }
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@Composable
private fun GroupHeader(
    group: ThreadGroup,
    count: Int,
    open: Boolean,
    collapsible: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .let { if (collapsible) it.clickable(role = Role.Button, onClick = onToggle) else it }
            .semantics(mergeDescendants = true) { heading() }
            .padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            group.title,
            color = if (group == ThreadGroup.AwaitingReview) scheme.primary else scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            if (collapsible) "$count · ${if (open) "recolher" else "mostrar"}" else "$count",
            color = scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 20.sp,
        )
    }
}

@Composable
private fun ThreadRow(
    thread: Thread,
    projectName: String?,
    now: Instant,
    highlighted: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val status = thread.status
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // O estado sai por extenso ao lado: o ícone só enfeita. A rotina sem disparo não tem estado.
        if (status != null) AgentStatusIcon(status = status.taskStatus(), size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                threadTitle(thread),
                color = if (highlighted) scheme.primary else scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(statusText(status), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                projectName?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp) }
                Text(runCountLabel(thread.runCount), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                Text(whenLabel(thread.updatedAt, now), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
            }
        }
    }
}

/** O status da última execução por extenso; a rotina que ainda não disparou espera o primeiro disparo. */
internal fun statusText(status: AgentRunStatus?): String = status?.label ?: "Aguardando o primeiro disparo"
