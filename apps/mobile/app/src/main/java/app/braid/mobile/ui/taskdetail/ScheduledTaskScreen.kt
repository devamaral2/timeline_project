package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.momentLabel
import app.braid.mobile.domain.task.runDurationLabel
import app.braid.mobile.domain.task.scheduledRunStatusName
import app.braid.mobile.domain.task.scheduledTaskStatusName
import app.braid.mobile.domain.timeline.scheduleError
import app.braid.mobile.domain.timeline.scheduleLabel
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.TaskKindMark
import java.time.Instant

private const val DISABLED_ALPHA = 0.6f

/** O detalhe da tarefa agendada: o status, "Executar agora", o agendamento, o que ela pede à IA e as execuções. */
@Composable
fun ScheduledTaskPage(
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    viewModel: ScheduledTaskViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // A releitura da execução aberta só anda com a tela à vista; voltar a ela relê tudo.
    LifecycleResumeEffect(Unit) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ScheduledTaskScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onRunNow = viewModel::runNow,
        onOpenTask = onOpenTask,
        onOpenProject = onOpenProject,
    )
}

@Composable
fun ScheduledTaskScreen(
    state: ScheduledTaskUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onRunNow: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenProject: (String) -> Unit,
) {
    val content = state as? ScheduledTaskUiState.Content
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "TAREFA AGENDADA", onBack = onBack)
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
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    ScheduledTaskUiState.Loading -> Message("Carregando tarefa…")
                    ScheduledTaskUiState.Missing -> Message("Tarefa não encontrada.", alert = true)
                    ScheduledTaskUiState.Failed -> {
                        Message("Não foi possível carregar a tarefa. Tente novamente.", alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ScheduledTaskUiState.Content -> Body(state, onRunNow, onOpenTask, onOpenProject)
                }
            }
        }
    }
}

@Composable
private fun Body(
    content: ScheduledTaskUiState.Content,
    onRunNow: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenProject: (String) -> Unit,
) {
    val task = content.task
    Header(content)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RunNowButton(busy = content.busy, onClick = onRunNow)
        content.runError?.let { NoticeLine(it) }
    }
    content.pullNotice?.let { NoticeLine(it) }
    content.scheduled?.schedule?.let { ScheduleSection(it, content.nextRuns) }
    if (content.problem == ScheduleProblem.Missing) Message(SCHEDULE_MISSING_TEXT)
    if (content.problem == ScheduleProblem.Failed) Message(SCHEDULE_LOAD_FAILED_TEXT, alert = true)
    Section("O que executa") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Ação") { FactText("Chamada à IA") }
        }
        if (task.description.isNotEmpty()) ClampedText(task.description) else Message("Sem instrução.")
    }
    if (content.showsRuns) RunsSection(content, onOpenTask)
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Projeto") { ProjectDetailLink(task.card.project, onOpenProject) }
        }
    }
    TaskRecordSection(task.createdAt, task.updatedAt, content.now)
}

/** O topo: o código do tipo, o título e, embaixo, o estado do agendamento por extenso. */
@Composable
private fun Header(content: ScheduledTaskUiState.Content) {
    val status = scheduledTaskStatusName(content.status)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TaskKindMark(content.task.card.kind, brand = true)
        Text(
            text = content.task.card.name,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 24.sp,
            lineHeight = 30.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.02).em,
        )
        Row(
            Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AgentStatusIcon(status = content.status, size = 16.dp, decorative = true)
            Text(status, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
    }
}

/** "Executar agora", na largura da tela; com uma execução aberta ou o pedido em voo, "Executando…" e desligado. */
@Composable
private fun RunNowButton(
    busy: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 44.dp)
            .alpha(if (busy) DISABLED_ALPHA else 1f)
            .background(scheme.primary, RoundedCornerShape(8.dp))
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(DetailIcons.play, size = 18.dp, color = scheme.onPrimary)
        Text(
            if (busy) "Executando…" else "Executar agora",
            color = scheme.onPrimary,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/** "Agendamento", só para leitura: a regra em uma frase e as próximas três execuções. */
@Composable
private fun ScheduleSection(
    schedule: Schedule,
    nextRuns: List<Instant>,
) {
    Section("Agendamento") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Quando") { FactText(if (scheduleError(schedule) != null) "Agendamento incompleto" else scheduleLabel(schedule)) }
            FactRow("Próxima execução") { FactText(nextRuns.firstOrNull()?.let(::momentLabel) ?: "nenhuma") }
            val later = nextRuns.drop(1)
            if (later.isNotEmpty()) {
                FactRow("Depois") {
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        later.forEach {
                            Text(
                                momentLabel(it),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontSize = 13.sp,
                                lineHeight = 20.sp,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** "Execuções": da mais recente para a mais antiga; tocar abre o detalhe da execução. */
@Composable
private fun RunsSection(
    content: ScheduledTaskUiState.Content,
    onOpenTask: (String) -> Unit,
) {
    val runs = content.runs
    Section("Execuções", count = if (content.loadingSchedule) null else runs.size.toString()) {
        when {
            content.loadingSchedule -> Message("Carregando execuções…")
            runs.isEmpty() -> Message("Nenhuma execução ainda.")
            else ->
                Column {
                    runs.forEachIndexed { index, run ->
                        if (index > 0) HorizontalDivider(color = hairlineColor())
                        RunRow(run) { onOpenTask(run.id) }
                    }
                }
        }
    }
}

@Composable
private fun RunRow(
    run: ScheduledRun,
    onClick: () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val status = scheduledRunStatusName(run.status)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // O status sai por extenso ao lado: o ícone só enfeita.
        AgentStatusIcon(status = run.status, size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                run.startedAt?.let(::momentLabel) ?: "Sem início",
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(status, color = muted, fontSize = 13.sp, lineHeight = 20.sp)
                runDurationLabel(run.startedAt, run.finishedAt)?.let { Text(it, color = muted, fontSize = 13.sp, lineHeight = 20.sp) }
            }
        }
    }
}
