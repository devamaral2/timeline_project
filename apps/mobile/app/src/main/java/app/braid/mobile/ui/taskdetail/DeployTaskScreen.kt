package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.deploy.DeployRun
import app.braid.mobile.domain.deploy.DeployRunStatus
import app.braid.mobile.domain.deploy.DeploySession
import app.braid.mobile.domain.deploy.DeploySessionState
import app.braid.mobile.domain.deploy.DeployStep
import app.braid.mobile.domain.deploy.DeployStepState
import app.braid.mobile.domain.deploy.deployDurationLabel
import app.braid.mobile.domain.deploy.deployFailure
import app.braid.mobile.domain.deploy.deployProgress
import app.braid.mobile.domain.deploy.deployRunElapsedMs
import app.braid.mobile.domain.deploy.deployRunFacts
import app.braid.mobile.domain.deploy.deploySessionAccessibleName
import app.braid.mobile.domain.deploy.deploySessionDurationMs
import app.braid.mobile.domain.deploy.deploySessionMeta
import app.braid.mobile.domain.deploy.deploySessionState
import app.braid.mobile.domain.deploy.deployStartedLine
import app.braid.mobile.domain.deploy.deployStepAccessibleName
import app.braid.mobile.domain.deploy.deployStepDurationMs
import app.braid.mobile.domain.deploy.isDeployRunning
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.TaskKindMark
import java.time.Instant

/** O detalhe da tarefa de deploy: o andamento do pipeline, as informações, as sessões com as etapas e, se falhou, a falha. */
@Composable
fun DeployTaskPage(
    onBack: () -> Unit,
    viewModel: DeployTaskViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val log by viewModel.log.collectAsStateWithLifecycle()
    // A releitura do instantâneo só anda com a tela à vista.
    LifecycleResumeEffect(Unit) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    DeployTaskScreen(
        state = state,
        log = log,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onToggleSession = viewModel::toggleSession,
        onSelectStep = viewModel::selectStep,
    )
}

@Composable
fun DeployTaskScreen(
    state: DeployTaskUiState,
    log: DeployLogView?,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onToggleSession: (String) -> Unit,
    onSelectStep: (sessionId: String, stepId: String) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        TopBar(onBack = onBack, onEdit = null, onDelete = null)
        BraidPullToRefresh(
            refreshing = (state as? DeployTaskUiState.Content)?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state is DeployTaskUiState.Content,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    DeployTaskUiState.Loading -> Message(DEPLOY_LOADING_TEXT)
                    is DeployTaskUiState.Missing -> Message(state.message, alert = true)
                    is DeployTaskUiState.Failed -> {
                        Message(state.message, alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is DeployTaskUiState.Content -> Body(state, log, onToggleSession, onSelectStep)
                }
            }
        }
    }
}

@Composable
private fun Body(
    content: DeployTaskUiState.Content,
    log: DeployLogView?,
    onToggleSession: (String) -> Unit,
    onSelectStep: (sessionId: String, stepId: String) -> Unit,
) {
    val run = content.run
    content.pullNotice?.let { Alert(it) }
    Header(content)
    ProgressSection(run, content.now)
    InfoSection(run)
    SessionsSection(content, log, onToggleSession, onSelectStep)
    FailureSection(run)
    TaskRecordSection(content.task.createdAt, content.task.updatedAt, content.now, changing = isDeployRunning(run))
}

/**
 * O topo: o código do tipo, o título serifado, a linha mono do commit e o status do agente solto à direita. Sem a
 * pílula de situação: a tarefa de deploy não tem situação (ADR 0023).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Header(content: DeployTaskUiState.Content) {
    val facts = deployRunFacts(content.run)
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TaskKindMark(content.task.card.kind, brand = true)
        Text(
            text = content.task.card.name,
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 32.sp,
            lineHeight = 36.sp,
            letterSpacing = (-0.015).em,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(facts.commit, color = scheme.onBackground, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 18.sp)
            if (facts.message.isNotEmpty()) {
                Text(facts.message, color = scheme.onSurfaceVariant, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 18.sp)
            }
        }
        Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.weight(1f))
            Text(content.run.status.label, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
            Spacer(Modifier.width(8.dp))
            AgentStatusIcon(status = content.run.status.taskStatus(), size = 16.dp, decorative = true)
        }
    }
}

private fun DeployRunStatus.taskStatus(): TaskStatus =
    when (this) {
        DeployRunStatus.Running -> TaskStatus.Running
        DeployRunStatus.Completed -> TaskStatus.Completed
        DeployRunStatus.Failed -> TaskStatus.Failed
        DeployRunStatus.Interrupted -> TaskStatus.Interrupted
    }

/**
 * "Andamento", sem título de seção como no desenho: "N de M etapas", o tempo decorrido (mono), a barra com uma fatia
 * por etapa, cada uma na cor do estado dela (a lista de Sessões diz o estado por extenso, então a cor nunca é a única
 * pista) e a linha "Começou às HH:MM".
 */
@Composable
private fun ProgressSection(
    run: DeployRun,
    now: Instant,
) {
    val progress = deployProgress(run)
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
            Text(progress.label, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
            Text(
                deployDurationLabel(deployRunElapsedMs(run, now)),
                color = scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 13.sp,
                lineHeight = 20.sp,
            )
        }
        Row(
            Modifier
                .fillMaxWidth()
                .height(8.dp)
                .semantics(mergeDescendants = true) {
                    contentDescription = progress.label
                    stateDescription = progress.label
                    progressBarRangeInfo = ProgressBarRangeInfo(progress.done.toFloat(), 0f..progress.total.toFloat())
                },
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            run.sessions.flatMap { it.steps }.forEach { step ->
                val color = sliceColor(step.state)
                Box(
                    Modifier
                        .weight(1f)
                        .defaultMinSize(minWidth = 2.dp)
                        .height(8.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(color.first.copy(alpha = color.second))
                        .clearAndSetSemantics { },
                )
            }
        }
        Text(
            deployStartedLine(run) { formatTime(it) },
            color = scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
    }
}

/** A cor da fatia da barra e a opacidade dela: aviso no que roda (decisão do desenho), falha em `destructive`, o resto no apagado. */
@Composable
private fun sliceColor(state: DeployStepState): Pair<Color, Float> {
    val tokens = braidTokens()
    val scheme = MaterialTheme.colorScheme
    return when (state) {
        DeployStepState.Pending -> tokens.hairline to 1f
        DeployStepState.Running -> tokens.warning to 1f
        DeployStepState.Passed -> tokens.success to 1f
        DeployStepState.Failed -> scheme.error to 1f
        DeployStepState.Warning -> tokens.warning to 1f
        DeployStepState.Stopped -> scheme.onSurfaceVariant to 1f
        DeployStepState.Skipped -> scheme.onSurfaceVariant to SKIPPED_SLICE_ALPHA
    }
}

private const val SKIPPED_SLICE_ALPHA = 0.4f

/** "Informações": o commit, o disparo, o destino e se os testes do mobile rodaram. */
@Composable
private fun InfoSection(run: DeployRun) {
    val facts = deployRunFacts(run)
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Commit") { MonoFact(facts.commit) }
            FactRow("Disparo") { FactText(facts.trigger) }
            FactRow("Destino") { MonoFact(facts.destination) }
            FactRow("Testes do mobile") { FactText(facts.mobileTests) }
        }
    }
}

@Composable
private fun MonoFact(text: String) {
    Text(
        text,
        color = MaterialTheme.colorScheme.onBackground,
        fontFamily = BraidMonoFont,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Medium,
    )
}

/**
 * "Sessões", `N/M` no título (as feitas e o total): uma gaveta por sessão do pipeline com o glifo, o nome, "estado ·
 * feitas/total etapas", a duração e a seta. Abre uma por vez; a que falhou, senão a que roda, vem aberta até a pessoa
 * escolher outra. Aberta, mostra as etapas como linhas escolhíveis; a que falhou (senão a que roda, senão a última)
 * vem escolhida. O painel do log da etapa escolhida fica abaixo da lista de etapas, dentro da gaveta aberta.
 */
@Composable
private fun SessionsSection(
    content: DeployTaskUiState.Content,
    log: DeployLogView?,
    onToggleSession: (String) -> Unit,
    onSelectStep: (sessionId: String, stepId: String) -> Unit,
) {
    val sessions = content.run.sessions
    val finished = sessions.count { deploySessionState(it) == DeploySessionState.Passed }
    Section("Sessões", count = "$finished/${sessions.size}") {
        Column {
            HorizontalDivider(color = hairlineColor())
            sessions.forEach { session ->
                val open = content.openSessionId == session.id
                SessionDrawer(session, content.now, open, onToggle = { onToggleSession(session.id) }) {
                    val selectedId = content.selectedStepId(session.id)
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        StepList(session, content.now, selectedId) { onSelectStep(session.id, it) }
                        session.steps.firstOrNull { it.id == selectedId }?.let { step ->
                            // O seguir e a rolagem do painel recomeçam a cada etapa.
                            key(step.id) { DeployLogPanel(step, log) }
                        }
                    }
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

@Composable
private fun SessionDrawer(
    session: DeploySession,
    now: Instant,
    open: Boolean,
    onToggle: () -> Unit,
    steps: @Composable () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val state = deploySessionState(session)
    val duration = deploySessionDurationMs(session, now)
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 56.dp)
                .clickable(role = Role.Button, onClick = onToggle)
                .semantics(mergeDescendants = true) {
                    contentDescription = deploySessionAccessibleName(session, now)
                    stateDescription = if (open) "Expandida" else "Recolhida"
                }.padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            DeployStepGlyph(state.stepState())
            Column(Modifier.weight(1f)) {
                Text(session.title, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                Text(
                    deploySessionMeta(session),
                    color = if (state == DeploySessionState.Failed) scheme.error else scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                )
            }
            if (duration != null) DurationText(duration)
            SvgIcon(
                BraidIcons.chevronDown,
                size = 16.dp,
                color = scheme.onSurfaceVariant,
                modifier = Modifier.rotate(if (open) 180f else 0f).clearAndSetSemantics { },
            )
        }
        if (open) Box(Modifier.padding(bottom = 12.dp)) { steps() }
    }
}

private fun DeploySessionState.stepState(): DeployStepState =
    when (this) {
        DeploySessionState.Failed -> DeployStepState.Failed
        DeploySessionState.Running -> DeployStepState.Running
        DeploySessionState.Stopped -> DeployStepState.Stopped
        DeploySessionState.Passed -> DeployStepState.Passed
        DeploySessionState.Pending -> DeployStepState.Pending
    }

@Composable
private fun DurationText(ms: Long) {
    Text(
        deployDurationLabel(ms),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontFamily = BraidMonoFont,
        fontSize = 13.sp,
        lineHeight = 20.sp,
    )
}

@Composable
private fun StepList(
    session: DeploySession,
    now: Instant,
    selectedId: String?,
    onSelect: (String) -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().semantics { contentDescription = "Etapas de ${session.title}" },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        session.steps.forEach { step -> StepRow(step, now, selected = step.id == selectedId) { onSelect(step.id) } }
    }
}

/** Uma etapa escolhível: a escolhida com fundo `brandSoft` e borda `brand`; o estado vai por extenso além da cor. */
@Composable
private fun StepRow(
    step: DeployStep,
    now: Instant,
    selected: Boolean,
    onSelect: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val shape = RoundedCornerShape(10.dp)
    val duration = deployStepDurationMs(step, now)
    val muted = step.state == DeployStepState.Skipped || step.state == DeployStepState.Stopped
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 44.dp)
            .clip(shape)
            .background(if (selected) tokens.brandSoft else Color.Transparent)
            .border(BorderStroke(1.dp, if (selected) tokens.brand else scheme.outline), shape)
            .selectable(selected = selected, role = Role.Button, onClick = onSelect)
            .semantics(mergeDescendants = true) { contentDescription = deployStepAccessibleName(step, now) }
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DeployStepGlyph(step.state)
        Column(Modifier.weight(1f)) {
            Text(
                step.name,
                color = if (muted) scheme.onSurfaceVariant else scheme.onBackground,
                fontFamily = BraidMonoFont,
                fontSize = 13.sp,
                lineHeight = 20.sp,
            )
            step.remark?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp) }
        }
        Text(step.state.label, color = stateColor(step.state), fontSize = 13.sp, lineHeight = 20.sp)
        if (duration != null) DurationText(duration)
    }
}

/** A cor da palavra do estado, a do web: `brandAccent` no que roda, aviso no aviso, `success` no feito, `destructive` na falha, o resto apagado. */
@Composable
private fun stateColor(state: DeployStepState): Color {
    val tokens = braidTokens()
    return when (state) {
        DeployStepState.Running -> tokens.brandAccent
        DeployStepState.Warning -> tokens.warning
        DeployStepState.Passed -> tokens.success
        DeployStepState.Failed -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
}

/**
 * O glifo da etapa, decorativo (o estado sai por extenso ao lado): o ícone quadrado de agente nos estados que ele
 * cobre. O que roda e o aviso levam a cor de aviso, a interrompida a apagada.
 */
@Composable
private fun DeployStepGlyph(state: DeployStepState) {
    val tokens = braidTokens()
    val tint =
        when (state) {
            DeployStepState.Running, DeployStepState.Warning -> tokens.warning
            DeployStepState.Stopped -> MaterialTheme.colorScheme.onSurfaceVariant
            else -> null
        }
    AgentStatusIcon(status = state.taskStatus(), size = 16.dp, tint = tint, decorative = true)
}

private fun DeployStepState.taskStatus(): TaskStatus =
    when (this) {
        DeployStepState.Pending -> TaskStatus.Queued
        DeployStepState.Running -> TaskStatus.Running
        DeployStepState.Passed, DeployStepState.Warning -> TaskStatus.Completed
        DeployStepState.Failed -> TaskStatus.Failed
        DeployStepState.Stopped -> TaskStatus.Interrupted
        DeployStepState.Skipped -> TaskStatus.Preparing
    }

/** "Falha": só quando o deploy falhou, com a conclusão do pipeline, a etapa que falhou e o aviso do timer. */
@Composable
private fun FailureSection(run: DeployRun) {
    val failure = deployFailure(run) ?: return
    val scheme = MaterialTheme.colorScheme
    Section("Falha") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            failure.conclusion?.let { Text(it, color = scheme.error, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium) }
            failure.stepName?.let {
                Row {
                    Text("Etapa: ", color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                    Text(it, color = scheme.onSurfaceVariant, fontFamily = BraidMonoFont, fontSize = 14.sp, lineHeight = 20.sp)
                }
            }
            Text(failure.timerNotice, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        }
    }
}

@Composable
private fun Alert(text: String) {
    Text(
        text,
        modifier = Modifier.padding(horizontal = 6.dp).semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
