package app.braid.mobile.ui.agentruns

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentrun.AgentRun
import app.braid.mobile.domain.agentrun.AgentRunDetail
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.agentrun.KIND_DEPLOY
import app.braid.mobile.domain.agentrun.KIND_SCHEDULED_RUN
import app.braid.mobile.domain.agentrun.RUN_SITUATIONS
import app.braid.mobile.domain.agentrun.runDuration
import app.braid.mobile.domain.agentrun.runKindLabel
import app.braid.mobile.domain.agentrun.runSituationName
import app.braid.mobile.domain.agentrun.runSituationOf
import app.braid.mobile.domain.agentrun.runTitle
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.chat.ModelSettingsTarget
import app.braid.mobile.domain.chat.modelSettingsTarget
import app.braid.mobile.domain.request.agentRunErrorText
import app.braid.mobile.domain.request.agentRunModelError
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.ui.chat.ModelSettingsLink
import app.braid.mobile.ui.computer.ComputerNotice
import app.braid.mobile.ui.computer.ScreenShortcut
import app.braid.mobile.ui.externalwrite.ExternalWriteActions
import app.braid.mobile.ui.externalwrite.ExternalWriteCards
import app.braid.mobile.ui.externalwrite.ExternalWritesFailure
import app.braid.mobile.ui.externalwrite.ExternalWritesState
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.ChoiceChip
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.FactText
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.ChoiceOption
import app.braid.mobile.ui.tasks.ChoiceSheet
import app.braid.mobile.ui.tasks.TaskSituationGlyph
import java.time.Instant

/**
 * A execução de agente (S31b, spec 346): o título, o estado, a situação (Para revisar, Reservadas, Revisadas, no mesmo botão
 * de escolha do status da tarefa; spec 364, #372), os fatos (tipo, projeto, tempo), a falha e o corpo próprio do tipo, que o
 * `kind` escolhe: o deploy (o pipeline, as sessões e o log) e a agendada (a tentativa e o caminho de volta à tarefa agendada).
 * Os demais tipos mostram só o pedido: o caminho até a conversa é a thread. É a versão enxuta da tela do web: sem as abas
 * Conversa e Processo, nem cancelar.
 */
@Composable
fun AgentRunPage(
    onBack: () -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenScheduled: (String) -> Unit,
    onOpenComputer: () -> Unit,
    onOpenModels: (ModelSettingsTarget) -> Unit = {},
    viewModel: AgentRunDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val writes by viewModel.writes.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    // O corpo do deploy tem o próprio ViewModel, que só nasce com uma execução de deploy; o puxar da tela relê os dois.
    var deploy by remember { mutableStateOf<DeployRunViewModel?>(null) }
    AgentRunScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = {
            viewModel.pull()
            deploy?.pull()
        },
        onChooseSituation = viewModel::chooseSituation,
        onOpenProject = onOpenProject,
        onOpenScheduled = onOpenScheduled,
        onOpenComputer = onOpenComputer,
        onOpenModels = onOpenModels,
        writes = writes,
        writeActions = ExternalWriteActions(viewModel::decideExternalWrite, viewModel::dismissExternalWriteWarning),
        onReloadWrites = viewModel::reloadExternalWrites,
        deployBody = {
            val model: DeployRunViewModel = hiltViewModel()
            deploy = model
            DeployRunBody(model)
        },
    )
}

@Composable
internal fun AgentRunScreen(
    state: AgentRunDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onChooseSituation: (TaskSituation) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenScheduled: (String) -> Unit,
    deployBody: @Composable () -> Unit,
    onOpenComputer: () -> Unit = {},
    onOpenModels: (ModelSettingsTarget) -> Unit = {},
    writes: ExternalWritesState = ExternalWritesState(),
    writeActions: ExternalWriteActions = ExternalWriteActions(),
    onReloadWrites: () -> Unit = {},
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        DetailTopBar(title = "EXECUÇÃO", onBack = onBack)
        BraidPullToRefresh(
            refreshing = (state as? AgentRunDetailUiState.Content)?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state is AgentRunDetailUiState.Content,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    AgentRunDetailUiState.Loading -> Message(RUN_LOADING_TEXT)
                    AgentRunDetailUiState.Missing -> Message(RUN_NOT_FOUND_TEXT, alert = true)
                    AgentRunDetailUiState.Failed -> {
                        Message(RUN_LOAD_FAILED_TEXT, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is AgentRunDetailUiState.Content -> {
                        state.pullNotice?.let { NoticeLine(it) }
                        state.situationNotice?.let { NoticeLine(it) }
                        val active = state.detail.run.status.active
                        state.conversation.computerNotice(active)?.let { ComputerNotice(it, state.detail.run.id) }
                        if (state.conversation.screenShortcut(active)) {
                            ScreenShortcut(state.conversation.waitingScreen, onOpenComputer)
                        }
                        Header(state.detail, state.savingSituation, onChooseSituation)
                        Facts(state.detail, state.now, onOpenProject)
                        state.detail.run.error
                            ?.takeIf { state.detail.run.status == AgentRunStatus.Failed }
                            ?.let { error ->
                                Failure(agentRunErrorText(error))
                                // A chave do modelo apagada ou recusada leva a "Provedores"; o modelo aposentado, a "Agentes".
                                agentRunModelError(error)?.let { failure ->
                                    ModelSettingsLink({ onOpenModels(modelSettingsTarget(failure.code, failure.text)) })
                                }
                            }
                        // Os pedidos de aprovação desta execução (ADR 0095), também da que já terminou.
                        if (writes.loadFailed) ExternalWritesFailure(onReloadWrites)
                        ExternalWriteCards(writes.requests, writes, writeActions)
                        Body(state.detail.run, deployBody, onOpenScheduled)
                    }
                }
            }
        }
    }
}

/**
 * O estado e o título: "Em andamento" com o ícone do estado, e o título da execução em serifa, como o do deploy; e, na que o
 * worker não conduz mais (e não é registro automático), a situação no mesmo botão de escolha do status da tarefa.
 */
@Composable
private fun Header(
    detail: AgentRunDetail,
    savingSituation: Boolean,
    onChooseSituation: (TaskSituation) -> Unit,
) {
    val run = detail.run
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AgentStatusIcon(status = run.status.taskStatus(), size = 16.dp, decorative = true)
            Text(
                run.status.label,
                modifier = Modifier.padding(start = 8.dp),
                color = scheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Text(
            text = runTitle(run),
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
        runSituationOf(run)?.let { SituationChoice(runTitle(run), it, savingSituation, onChooseSituation) }
    }
}

/** O seletor da situação: o glifo e o nome com a seta, que abre a folha das três opções (o `TaskChoice` do web). */
@Composable
private fun SituationChoice(
    title: String,
    situation: TaskSituation,
    saving: Boolean,
    onChoose: (TaskSituation) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val name = runSituationName(situation)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        ChoiceChip(description = "Situação: $name. Trocar a situação de “$title”", enabled = !saving, onClick = { open = true }) {
            TaskSituationGlyph(situation, size = 18.dp, description = "")
            Text(name, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
    }
    if (open) {
        RunSituationSheet(
            runTitle = title,
            current = situation,
            onPick = {
                open = false
                onChoose(it)
            },
            onDismiss = { open = false },
        )
    }
}

/** As três opções na folha inferior do status da tarefa: o glifo e o nome de cada uma, a atual marcada. */
@Composable
private fun RunSituationSheet(
    runTitle: String,
    current: TaskSituation,
    onPick: (TaskSituation) -> Unit,
    onDismiss: () -> Unit,
) {
    ChoiceSheet(description = "Situação de “$runTitle”", onDismiss = onDismiss) {
        RUN_SITUATIONS.forEach { situation ->
            ChoiceOption(name = runSituationName(situation), selected = situation == current, onClick = { onPick(situation) }) {
                TaskSituationGlyph(situation, size = 18.dp, description = "")
            }
        }
    }
}

@Composable
private fun Facts(
    detail: AgentRunDetail,
    now: Instant,
    onOpenProject: (String) -> Unit,
) {
    val run = detail.run
    Column {
        HorizontalDivider(color = hairlineColor())
        FactRow("Status") {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AgentStatusIcon(status = run.status.taskStatus(), size = 16.dp, decorative = true)
                FactText(run.status.longLabel)
            }
        }
        FactRow("Tipo") { FactText(runKindLabel(run.kind)) }
        FactRow("Projeto") {
            detail.project?.let { ProjectDetailLink(it, onOpenProject) } ?: FactText("Sem projeto")
        }
        FactRow("Tempo") { FactText(timeText(run, now)) }
    }
}

/** "Criada hoje, 09:00" e, terminada, " · durou 1 min". */
internal fun timeText(
    run: AgentRun,
    now: Instant,
): String {
    val created = "Criada ${whenLabel(run.createdAt, now)}"
    val duration = runDuration(run)?.takeUnless { run.status.active }
    return if (duration != null) "$created · durou $duration" else created
}

@Composable
private fun Failure(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** O corpo próprio do tipo (`RunKindBody` do web): o deploy e a agendada; os outros só o pedido e a conversa. */
@Composable
private fun Body(
    run: AgentRun,
    deployBody: @Composable () -> Unit,
    onOpenScheduled: (String) -> Unit,
) {
    when (run.kind) {
        KIND_DEPLOY -> deployBody()
        KIND_SCHEDULED_RUN -> ScheduledOrigin(run, onOpenScheduled)
        else -> {
            if (run.prompt.isNotBlank()) {
                Section("Pedido") {
                    Text(run.prompt, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
                }
            }
        }
    }
}

/** A execução de uma tarefa agendada: a tentativa e o caminho de volta ao agendamento que a gerou. */
@Composable
private fun ScheduledOrigin(
    run: AgentRun,
    onOpenScheduled: (String) -> Unit,
) {
    Section("Agendamento") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Tarefa agendada") {
                val scheduleId = run.meta.scheduledTaskId
                if (scheduleId != null) {
                    UnderlinedAction("Ver a tarefa agendada", onClick = { onOpenScheduled(scheduleId) })
                } else {
                    FactText("Execução agendada")
                }
            }
            run.meta.attempt?.takeIf { it > 0 }?.let { attempt ->
                FactRow(
                    "Tentativa",
                ) { Text("$attempt", color = MaterialTheme.colorScheme.onBackground, fontFamily = BraidMonoFont, fontSize = 14.sp) }
            }
        }
    }
}
