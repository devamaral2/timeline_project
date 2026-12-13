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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.runKindLabel
import app.braid.mobile.domain.agentrun.runTitle
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.thread.ThreadChoice
import app.braid.mobile.domain.thread.ThreadDetail
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.canClear
import app.braid.mobile.domain.thread.groupOf
import app.braid.mobile.domain.thread.runCountLabel
import app.braid.mobile.domain.thread.threadTitle
import app.braid.mobile.ui.agentruns.taskStatus
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.FactText
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

/**
 * Uma thread aberta (ADR 0045): o título, o status da última execução, os controles de decisão (Aguardar revisão, Reservar,
 * Finalizar, Limpar), que valem para a thread inteira, os fatos (situação, projeto, atividade) e as execuções dela, da mais nova
 * para a mais antiga, cada uma com o próprio status e o caminho até o detalhe. A conversa e a tarefa agendada que deram origem à
 * thread têm o seu atalho.
 */
@Composable
fun ThreadPage(
    onBack: () -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (String) -> Unit,
    onOpenScheduled: (String) -> Unit,
    viewModel: ThreadDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ThreadScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onChoose = viewModel::choose,
        onOpenRun = onOpenRun,
        onOpenProject = onOpenProject,
        onOpenConversation = onOpenConversation,
        onOpenScheduled = onOpenScheduled,
    )
}

@Composable
internal fun ThreadScreen(
    state: ThreadDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onChoose: (ThreadSituation?) -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenConversation: (String) -> Unit,
    onOpenScheduled: (String) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "THREAD", onBack = onBack)
        BraidPullToRefresh(
            refreshing = (state as? ThreadDetailUiState.Content)?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state is ThreadDetailUiState.Content,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    ThreadDetailUiState.Loading -> Message(THREAD_LOADING_TEXT)
                    ThreadDetailUiState.Missing -> Message(THREAD_NOT_FOUND_TEXT, alert = true)
                    ThreadDetailUiState.Failed -> {
                        Message(THREAD_LOAD_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ThreadDetailUiState.Content -> {
                        Header(state.detail)
                        Controls(state.detail, state.saving, onChoose)
                        state.notice?.let { NoticeLine(it) }
                        Facts(state, onOpenProject)
                        Origins(state.detail, onOpenConversation, onOpenScheduled)
                        Runs(state.detail, state.now, onOpenRun)
                    }
                }
            }
        }
    }
}

/** O status da última execução com o ícone dele, e o título da thread em serifa. */
@Composable
private fun Header(detail: ThreadDetail) {
    val scheme = MaterialTheme.colorScheme
    val thread = detail.thread
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            thread.status?.let { AgentStatusIcon(status = it.taskStatus(), size = 16.dp, decorative = true) }
            Text(
                "${statusText(thread.status)} · ${runCountLabel(thread.runCount)}",
                modifier = Modifier.padding(start = if (thread.status != null) 8.dp else 0.dp),
                color = scheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Text(
            text = threadTitle(thread),
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
    }
}

/**
 * Os controles da thread: a situação atual fica ligada (selecionada) e tocar nela de novo a limpa; "Limpar" devolve a thread a
 * Recentes (ou a Rotinas, na rotina).
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun Controls(
    detail: ThreadDetail,
    saving: Boolean,
    onChoose: (ThreadSituation?) -> Unit,
) {
    val thread = detail.thread
    FlowRow(
        Modifier.semantics { contentDescription = "Decisão sobre a thread" },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ThreadChoice.entries.forEach { choice ->
            val on = thread.situation == choice.situation
            Row(Modifier.semantics { selected = on }) {
                BraidPill(
                    text = if (on) choice.done else choice.label,
                    onClick = { onChoose(if (on) null else choice.situation) },
                    enabled = !saving,
                    brandDot = on,
                )
            }
        }
        BraidPill(text = "Limpar", onClick = { onChoose(null) }, enabled = !saving && canClear(thread))
    }
}

@Composable
private fun Facts(
    state: ThreadDetailUiState.Content,
    onOpenProject: (String) -> Unit,
) {
    val thread = state.detail.thread
    Column {
        HorizontalDivider(color = hairlineColor())
        // O status é o do agente (a última execução) e a situação a decisão da pessoa: as duas linhas convivem (ADR 0046).
        thread.status?.let { status ->
            FactRow("Status") {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AgentStatusIcon(status = status.taskStatus(), size = 16.dp, decorative = true)
                    FactText(status.longLabel)
                }
            }
        }
        FactRow("Situação") { FactText(groupOf(thread).title) }
        FactRow("Projeto") { state.project?.let { ProjectDetailLink(it, onOpenProject) } ?: FactText("Projeto padrão") }
        FactRow("Atividade") { FactText(whenLabel(thread.updatedAt, state.now)) }
    }
}

/** A conversa e a tarefa agendada que deram origem à thread: o id da thread é o delas. */
@Composable
private fun Origins(
    detail: ThreadDetail,
    onOpenConversation: (String) -> Unit,
    onOpenScheduled: (String) -> Unit,
) {
    val thread = detail.thread
    if (thread.kind == "chat") UnderlinedAction("Abrir a conversa", onClick = { onOpenConversation(thread.id) })
    if (thread.kind == "routine") UnderlinedAction("Abrir a tarefa agendada", onClick = { onOpenScheduled(thread.id) })
}

@Composable
private fun Runs(
    detail: ThreadDetail,
    now: Instant,
    onOpenRun: (String) -> Unit,
) {
    Section("Execuções", count = detail.thread.runCount.toString()) {
        if (detail.runs.isEmpty()) {
            Message("Esta rotina ainda não disparou.")
        } else {
            Column {
                HorizontalDivider(color = hairlineColor())
                detail.runs.asReversed().forEach { run ->
                    RunRow(run, now) { onOpenRun(run.id) }
                    HorizontalDivider(color = hairlineColor())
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
        AgentStatusIcon(status = run.status.taskStatus(), size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(runTitle(run), color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(runKindLabel(run.kind), color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                Text(run.status.label, color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                Text(
                    listOfNotNull(whenLabel(run.createdAt, now), runDuration(run)?.takeUnless { run.status.active }).joinToString(" · "),
                    color = scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}
